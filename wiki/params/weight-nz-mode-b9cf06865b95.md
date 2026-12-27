---
id: weight-nz-mode-b9cf06865b95
title: weight_nz_mode
type: param
summary: >-
  控制线性层与 MoE 权重是否转换为昇腾专用 FRACTAL_NZ 分形排布（0 禁用、1 仅量化权重、2 含浮点权重）；默认 1 在涉及权重卸载的 Sleep Mode 唤醒或 RL 权重热更新时会触发报错，须显式设为 0（rl_config 会自动清零，v0.34.0+ 仅释放 KV Cache 的 KV-only 休眠已放行）。
aliases:
  - FRACTAL_NZ 权重模式
  - NZ 权重排布模式
relations:
  - to: tensor-layout
    kind: builds-on
    note: 控制权重从行优先 ND 转换为 FRACTAL_NZ 分形排布的三档模式
  - to: sleep-mode
    kind: conflicts-with
    note: weight_nz_mode != 0 会导致权重卸载/唤醒直接抛错，需显式设为 0
  - to: ascend-config-system
    kind: builds-on
    note: AscendConfig 顶层字段及 rl_config 自动清零逻辑所在配置体系
verified:
  - releases/v0.30.0
origin: seed
evidence: C
updated: '2026-12-02'
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L615'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L379-L384'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L655-L656'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L375-L410'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L279-L325'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L310-L320'
  - 'vllm-ascend@c09d3e20:vllm_ascend/batch_invariant.py#L106-L116'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/w4a4/w4a4_mxfp4.py#L207'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1392-L1462'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1735-L1778'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它控制什么，和旧环境变量是什么关系？

`weight_nz_mode` 控制模型权重加载完成后，把哪些权重从通用行优先 **ND（N-Dimensional 普通连续内存排布）** 转成昇腾矩阵计算单元偏好的 **`FRACTAL_NZ`（按固定硬件微块切分重排的分形排布）**；它在 `v0.30.0` 主基线已取代旧环境变量 `VLLM_ASCEND_ENABLE_NZ`，默认值为 `1`。

## 为什么存在

昇腾 AI Core 中的矩阵计算单元（Cube）按固定微块读取权重（FP16/BF16 为 `16×16`，INT8 为 `16×32`）。标准行优先 ND 布局在搬运微块时访存效率偏低，因此推理引擎会在加载权重后调用 `npu_format_cast` 将权重重排成 `FRACTAL_NZ`（排布原理见[张量排布](../concepts/tensor-layout.md)）。

由于不同精度与运维场景的收益、约束差距明显，框架划出三档模式：

- **纯浮点模型（BF16 / FP16）**：在 Atlas A2 / A3 上默认不强制转 NZ，省去重排耗时与格式限制；只有追求极限矩阵乘吞吐或使用 `xlite`（昇腾轻量级浮点推理算子后端）浮点优化时才手动开到 `2`。
- **低比特量化模型（W8A8 / W4A8 等）**：Decode 访存与 Cube 指令高度依赖分形排布，默认 `1` 即自动转换量化权重。
- **强化学习（RL）权重热更新与 Sleep Mode（休眠显存释放）**：分形排布会破坏原地权重拷入与地址复用的一致性，因此要求整卡权重停留在普通 ND（`0`）。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| `0` | 禁用 NZ | 线性层与 MoE 权重保持普通 ND；Sleep Mode 权重卸载与 RL 热更新必需此值 |
| `1`（默认） | 仅量化权重转 NZ | W8A8 / W4A8 等量化权重转 `FRACTAL_NZ`，BF16 / FP16 保持 ND |
| `2` | 量化与浮点均转 NZ | BF16 / FP16 权重也一并重排，部分算子（如 `xlite`）可获额外提速 |
| 310P 特例 | `WeightLayoutPolicy.FORCE_NZ` | Atlas 300I DUO 硬件档强制使用 NZ，不受 `weight_nz_mode=0` 关闭 |
| MXFP4 例外 | 保持 ND | 打包后的 `MXFP4` 权重即使开启 NZ 仍保留 ND |
| 自动清零场景 | `rl_config` 或 `VLLM_BATCH_INVARIANT` | 开启 RL 配置或批不变确定性模式时，运行时自动覆写为 `0` |
| 旧环境变量 | `VLLM_ASCEND_ENABLE_NZ` 已退役 | `v0.30.0` 已从 `envs.py` 移除，须改写进 `additional_config["weight_nz_mode"]` |

## 开了的代价与常见坑

1. **BF16 跑 Sleep Mode 默认也会在唤醒时报错**：很多人以为默认 `1` 没把 BF16 转 NZ 就没问题，但 `NPUWorker.wake_up()` 与 `start_weight_update()` 直接检查 `weight_nz_mode != 0`。在 `Ascend 910B3` 实测 `Qwen3-8B`（BF16）时，默认 `weight_nz_mode=1` 可以进入 `sleep(level=1)` 释放 `48.37 GiB` 显存，但在 `wake_up()` 时立即抛出 `ValueError: FRACTAL_NZ mode is enabled...`；显式加上 `--additional-config '{"weight_nz_mode": 0}'`（或开启 `rl_config.enabled=true`）后唤醒成功且输出完全一致（注：`v0.34.0+` 针对仅释放 KV Cache、权重常驻的 KV-only sleep/wake 放宽了此检查，但涉及权重卸载/唤醒仍要求 `0`）。
2. **首次格式转换的冷启动延迟**：进程首次调用 `torch_npu.npu_format_cast(..., ACL_FORMAT_FRACTAL_NZ)` 会触发 CANN / ACL 流与转换算子懒初始化。`910B3` 微基准测得第一次转换耗时 `7.1618 s`，第二次骤降至 `0.0007 s`（属于一次性冷启动成本）。
3. **非法值启动即报错**：`AscendConfig` 强校验取值仅限 `(0, 1, 2)`，传入其他整数启动即抛 `ValueError`。

## 何时改用其他组合

- **需要启用 `--enable-sleep-mode`（含权重卸载）、RL 在线更新权重或 `VLLM_BATCH_INVARIANT`**：必须传 `{"weight_nz_mode": 0}`（或启用 `rl_config: {"enabled": true}` 自动覆盖）。
- **开启 `enable_fused_mc2=1/2` 或 W8A8 / W4A8 量化推理**：保持默认 `1`。
- **BF16 / FP16 大模型调优 `xlite` 且不用 Sleep Mode**：可评估设为 `2` 后对比端到端吞吐。

想把 `weight_nz_mode` 和 Sleep Mode、RL 权重更新、`enable_fused_mc2` 放在同一份启动配置里检查是否互斥或被静默改写，可以[在推理工作台中试配与校验本参数 →](#/tools?fromPage=weight-nz-mode-b9cf06865b95&knob=cfg_weight_nz_mode)，并对照[昇腾附加配置体系](../concepts/ascend-config-system.md)核对各档位边界。

## 对照源码

- **字段声明、枚举校验与 `rl_config` 自动清零**：`c09d3e20:ascend_config.py#L615, #L379-L384, #L655-L656` [C1][C2][C3]。
- **转换分流、硬件特例与例外**：`c09d3e20:utils.py#L375-L410` [C4]、`hardware_profile.py#L310-L320` [C6]、`batch_invariant.py#L106-L116` [C7] 与 `w4a4_mxfp4.py#L207` [C8]。
- **Sleep Mode / 权重更新拦截**：`c09d3e20:worker/worker.py#L279-L325` [C5]。
- **910B3 实测**：`raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md`（§06 [M9] 与 §07 [M10]）记录了 `Qwen3-8B`（`v0.30.0`）首帧 `npu_format_cast` `7.1618 s`、`weight_nz_mode=0` 正常唤醒以及默认 `1` 唤醒报 `FRACTAL_NZ mode is enabled` 的完整实测。
- **待核**：Atlas A3 / A5 上将 BF16 模型由 `1` 改为 `2` 的实际 TTFT / TPOT 收益尚未在本机实测 [!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["weight_nz_mode"]` |
| 所属类 | `AscendConfig` |
| 类型 | `int` |
| 默认表达式 | `1` |
| 定义 | `vllm_ascend/ascend_config.py:615` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.weight_nz_mode not in (0, 1, 2):
    raise ValueError(f'weight_nz_mode must be one of 0, 1, or 2; got {self.weight_nz_mode}')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.weight_nz_mode` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
