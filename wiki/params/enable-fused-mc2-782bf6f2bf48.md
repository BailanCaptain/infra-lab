---
id: enable-fused-mc2-782bf6f2bf48
title: enable_fused_mc2
type: param
summary: >-
  控制 MoE 层是否把 Dispatch 分发、路由专家 FFN 与 Combine 归约融合成单个通算融合大算子 FUSED_MC2（dispatch_ffn_combine 或 CANN MegaMoe）；取代旧环境变量 VLLM_ASCEND_ENABLE_FUSED_MC2，v0.30.0/v0.32.0rc 支持 0/1/2，v0.34.0/main 新增 3 档融合共享专家。
aliases:
  - enable_fused_mc2
  - MoE 通算融合开关
relations:
  - to: moe-comm-dispatch
    kind: builds-on
    note: 在 MoE 通信选路中选择 FUSED_MC2（dispatch_ffn_combine / MegaMoe）路径
  - to: moe
    kind: builds-on
    note: 将 MoE 的路由分发、两层矩阵乘与归约融合成单一通算算子
  - to: multistream-overlap-shared-expert-8d7558953faf
    kind: conflicts-with
    note: enable_fused_mc2=1（含 2/3 归一后）会自动强制关闭多流共享专家重叠
verified:
  - releases/v0.30.0
origin: seed
evidence: C
updated: '2026-12-02'
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L605'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L661-L672'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L840-L860'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1005-L1010'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_forward_context.py#L297-L413'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L281-L343'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/moe_comm_method.py#L580-L611'
  - 'vllm-ascend@c09d3e20:vllm_ascend/lora/fused_moe.py#L176-L180'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它控制什么，四个整数档位怎么选？

`enable_fused_mc2` 控制 **MoE（混合专家）** 模型的路由专家是否把跨卡分发（Dispatch）、专家两层前馈矩阵乘（FFN）与结果收回合并（Combine）融合成单个 **通算融合大算子（`FUSED_MC2`，即 `dispatch_ffn_combine` 或 `CANN MegaMoe`）**；它默认 `0`（关闭），已取代旧环境变量 `VLLM_ASCEND_ENABLE_FUSED_MC2`。

## 为什么存在

在常规 `AllToAll` 或标准分段 `MC2`（矩阵乘通信并行原语）路径下，一个 MoE 路由层至少要依次调用 Token 分发、门控上投影（GMM1）、激活量化、下投影（GMM2）与通信聚合多颗算子。每两步之间的算子发射延迟和全局显存（GM）读写都会拉长中小批量的 Decode 尾延迟（选路全貌见 [MoE 通信与分发策略](../concepts/moe-comm-dispatch.md)）。

`FUSED_MC2` 把这一整段压缩进单个片上通算融合核，减少核调度与显存往返，并按融合深度划出四个整数档位：

- **`0`（默认）**：关闭通算融合，走常规 `MC2` / `AllToAll` / `AllGather` 选路。
- **`1`（`dispatch_ffn_combine`）**：常规通算融合算子，主要面向 Atlas A3 上的 W8A8 模型（需量化权重预融合缩放偏置 `w1_scale_bias` / `w2_scale_bias`），要求 `ep_world_size <= 32`。
- **`2`（`CANN MegaMoe`）**：借助 `cann_ops_transformer` 算子包提供的 `MegaMoe` 融合算子与独立对称缓冲（symmetric buffer）。在 `v0.30.0` 校验期内先探测包并记录 MegaMoe 标记，再把字段内部归一为 `1`。
- **`3`（`v0.34.0+` 新增：`MegaMoe + 共享专家融合`）**：进一步把共享专家并入同一个 `MegaMoe` 算子，支持 **Atlas A5（MXFP）与 Atlas A3（INT8：`W8A8`/`W4A8` 路由 + `W8A8` 共享）** 的非 Latent-MoE 模型，仅 Atlas A2 / 310P 抛 `NotImplementedError`（详见 [megamoe_shared_expert_fusion](megamoe-shared-expert-fusion-5a99901d47e6.md)）。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 取值范围（`v0.30.0` / `v0.32.0rc`） | `0` / `1` / `2` | `0` 关闭；`1` 启用 `dispatch_ffn_combine`；`2` 尝试启用 `CANN MegaMoe`；传 `3`（或范围外整数）会在 `derive_and_validate` 触发 `AssertionError` |
| 取值范围（`v0.34.0` / `main`） | `0` / `1` / `2` / `3` | `3` 额外派生内部标志 `megamoe_shared_expert_fusion=True`，支持 Atlas A5（MXFP）与 Atlas A3（INT8）非 Latent-MoE；范围外整数在输入校验期抛 `ValueError` |
| Atlas A2 选路（`v0.30.0` / `v0.32.0rc`） | 不走 `FUSED_MC2` | 早期策略只按容量与专家密度选标准 `MC2` 或 `ALLGATHER`，传 `1/2` 不进入融合路径 |
| Atlas A2 选路（`v0.34.0` / `main`） | 开放 `FUSED_MC2` 快速路径（`1/2`） | 在容量与专家密度判据前优先匹配 `use_cann_megamoe`（`2`）或 `enable_fused_mc2 == 1` 且 `ep_world_size <= 32`；传 `3` 仍直接抛 `NotImplementedError` |
| Atlas A3 选路 | `FUSED_OR_CAPACITY` | `use_cann_megamoe` 为真，或 `enable_fused_mc2 == 1` 且 `ep_world_size <= 32` 时进 `FUSED_MC2`（非 MiniMax M3 模型未装 `cann_ops_transformer` 传 `2` 会保留 `1` 走 `dispatch_ffn_combine`） |
| Atlas A5 选路 | `CAPACITY_AND_WORLD_SIZE` | `enable_fused_mc2 == 1` 且支持 MegaMoe 时进入 `FUSED_MC2`；不兼容量化的投机草稿层自动绕过 |
| 告警回退边界 | 已装 `cann_ops_transformer` 但模型不支持 MegaMoe，或命中限幅 SwiGLU | 打印告警并将 `enable_fused_mc2` 重置回 `0`；`v0.34.0`/`main` 中限幅 SwiGLU 先清 `enable_fused_mc2`（保留 `multistream_overlap_shared_expert`），但会先跑完档位 `3` 的硬件/模型校验再清派生标志 |
| 自动覆写互斥 | `multistream_overlap_shared_expert` | `enable_fused_mc2=1`（含 `2/3` 归一且未退回 `0`）打印 warning 告警并把共享专家多流重叠改回 `False` |
| 旁路与硬报错 | LoRA+EP 旁路 `ALLTOALL`；`hierarchy` / MiniMax M3 无 MegaMoe 报错 | `mc2_comm_alg == "hierarchy"`（分层集合通信算法）抛 `ValueError`；MiniMax M3 传 `1` 或未装 `cann_ops_transformer` 时传 `2` 均抛 `AssertionError` |

## 开了的代价与常见坑

1. **与共享专家多流重叠存在告警覆盖互斥（限幅 SwiGLU 降级顺序细节）**：同时配置 `multistream_overlap_shared_expert: true` 和 `enable_fused_mc2: 1`（或 `2` / `3`）且未退回 `0` 时，校验器会打印 warning 告警并把 `multistream_overlap_shared_expert` 无条件写回 `False`，不会叠加「双重加速」。在 `v0.34.0`/`main` 中，若模型命中逐层 SwiGLU 限幅回退，会**先于**该互斥校验将 `enable_fused_mc2` 降为 `0`（从而保留 `multistream_overlap_shared_expert`），但会故意把 `_megamoe_supported` 与 `megamoe_shared_expert_fusion` 留到 `_validate_megamoe_shared_expert_fusion` 执行完之后才清零——因此即便命中限幅 SwiGLU，在不支持档位 `3` 的 Atlas A2 / 310P 或 Latent-MoE 上设 `3` 仍会抛 `NotImplementedError` 终止启动。
2. **传 `2` 时的两类不同回退**：校验期先把 `2` 归一成 `1` 并探测 `cann_ops_transformer` 包。若已装包但当前模型结构不支持 MegaMoe，会把 `enable_fused_mc2` 清零为 `0`；若环境压根没装 `cann_ops_transformer`，`enable_fused_mc2` 在输入校验期先保留为 `1`，随后进入 `derive_and_validate`：无逐层 SwiGLU 限幅的普通模型在 A3（`ep <= 32`）会继续走 `dispatch_ffn_combine`、A5 退回常规选路；命中逐层 SwiGLU 限幅的普通模型会在 `fallback_for_swiglu_limits` 降回 `0`（并保留 `multistream_overlap_shared_expert`）；而 **MiniMax M3（无论传 `2` 还是 `v0.34.0+` 传 `3`，只要未装该包）会在 SwiGLU 限幅回退之前直接撞上 `AssertionError` 报错退出**（因为 `dispatch_ffn_combine` 不支持 MiniMax M3 SwiGLU-OAI）。
3. **LoRA 旁路与启动硬报错边界**：MoE + LoRA + EP 在正常推理前向与 `_dummy_run` 中会被 `select_moe_comm_method()` 提前旁路到 `MoECommType.ALLTOALL`（不报错也不改字段值）；`lora/fused_moe.py` 的 `AssertionError` 只是绕过前向上下文直调融合路径时的防御断言。真正会在启动期直接失败的是：`mc2_comm_alg: "hierarchy"`（`ValueError`）、MiniMax M3 无 MegaMoe 时传 `1` 或缺包传 `2`/`3`（`AssertionError`）、`v0.30.0` / `v0.32.0rc` 传 `3`（`AssertionError`），以及 `v0.34.0+` 在 Atlas A2 / 310P 或 Latent-MoE 上设 `3`（`NotImplementedError`）。

## 何时改用其他组合

- **Atlas A3 / A5（及 `v0.34.0+` Atlas A2）大 EP 低延迟 Decode（无 LoRA、无 `hierarchy`）**：评估 `1`（A3 / `v0.34.0+` A2 W8A8 且 `ep <= 32`）或 `2`（`CANN MegaMoe`）；A3（INT8）或 A5（MXFP）带共享专家模型在 `v0.34.0+` 可评估 `3`。
- **开启 MoE LoRA、使用 `mc2_comm_alg: "hierarchy"`，或依赖多流共享专家重叠**：保持 `enable_fused_mc2: 0`。

想逐档对比 `enable_fused_mc2` 与 `multistream_overlap_shared_expert`、`HCCL_BUFFSIZE`、`weight_nz_mode` 的互斥与依赖，可以[在推理工作台中试配与校验本参数 →](#/tools?fromPage=enable-fused-mc2-782bf6f2bf48&knob=cfg_enable_fused_mc2)，并结合[昇腾附加配置体系](../concepts/ascend-config-system.md)核对各档位约束。

## 对照源码

- **字段声明、`2->1` 归一化、多流互斥与 `hierarchy` 拦截**：`c09d3e20:ascend_config.py#L605, #L661-L672, #L840-L860, #L1005-L1010` [C1][C2][C3][C4]。
- **硬件选路策略与 LoRA 旁路**：`c09d3e20:ascend_forward_context.py#L297-L413` [C5] 与 `device/hardware_profile.py#L281-L343` [C6]。
- **融合算子执行体与 LoRA 防御断言**：`c09d3e20:ops/fused_moe/moe_comm_method.py#L580-L611` [C7] 与 `lora/fused_moe.py#L176-L180` [C8]；各硬件代际（A2/A3/A5）实际落入路径由上述配置校验与前向选路联立推导 [D]。
- **待核**：本工作区无 Atlas A3 / A5 实机，未实测 `dispatch_ffn_combine` 与 `MegaMoe` 各档位吞吐对比 [!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["enable_fused_mc2"]` |
| 所属类 | `AscendConfig` |
| 类型 | `int` |
| 默认表达式 | `0` |
| 定义 | `vllm_ascend/ascend_config.py:605` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.enable_fused_mc2 in (0, 1):
    _MEGA_MOE_SUPPORTED = False
elif self.enable_fused_mc2 == 2:
    _MEGA_MOE_SUPPORTED = importlib.util.find_spec('cann_ops_transformer') is not None
    self.enable_fused_mc2 = 1
````

````python
if self.enable_fused_mc2 == 1 and self.multistream_overlap_shared_expert:
    self.multistream_overlap_shared_expert = False
    logger.warning_once('enable_fused_mc2 and multistream_overlap_shared_expert cannot be enabled at the same time. Setting multistream_overlap_shared_expert to False.')
````

````python
if self.enable_fused_mc2 == 1 and is_mega_moe_supported() and (not self._is_megamoe_supported_by_config(vc)):
    self.enable_fused_mc2 = 0
    logger.warning_once('MegaMoe is not supported for this model config; additional_config.enable_fused_mc2 will be set to 0.')
````

````python
if self.enable_fused_mc2:
    raise ValueError('fused mc2 op cannot be used with hierarchy communication. Please set additional_config.enable_fused_mc2 to 0.')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_fused_mc2` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
