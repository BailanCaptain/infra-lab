---
id: enable-fused-mc2-782bf6f2bf48
title: enable_fused_mc2
type: param
summary: >-
  enable_fused_mc2 控制混合专家层的跨卡分发、专家计算和结果合并能否放进同一个算子。默认值为 0，档位 3 还会尝试把共享专家并入 MegaMoE。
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
verified: [releases/v0.34.0]
origin: seed
evidence: C
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L715'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L715-L719'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L781-L800'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L909-L935'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1038'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1069-L1072'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1095-L1112'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1114-L1144'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L87-L97'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L333-L389'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L432-L452'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L429-L528'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_comm_method.py#L676-L696'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_comm_method.py#L532-L544'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_comm_method.py#L573-L641'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/lora/fused_moe.py#L183-L188'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/expert_transfer/expert_offload_config.py#L120-L122'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L200-L261'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1216-L1311'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L70'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它控制什么，四个整数档位怎么选？

在 [MoE 通信与分发](../concepts/moe-comm-dispatch.md) 中，路由器为每个词元挑选专家。常规路径先跨卡分发，再做两次矩阵乘和中间的激活，最后把结果送回。把这几步交给一个算子，有机会减少下发次数和显存读写。共享专家处理每个词元，是否把这部分工作一并交给融合算子，正是档位 `2` 和 `3` 的区别。

## 事实表

`--additional-config '{"enable_fused_mc2": 3}'` 中填的是整数。输入校验只接受下面四档，其他整数触发 `ValueError`。环境变量 `VLLM_ASCEND_ENABLE_FUSED_MC2` 已不再受支持。

| 档位 | 请求的计算路径 | 选用条件 |
| --- | --- | --- |
| `0`（默认） | 关闭 `FUSED_MC2` | 仍可按设备和批量选普通 MC2、AllToAll 或 AllGather |
| `1` | `dispatch_ffn_combine` | A2 / A3 的快速路径要求 EP 组不超过 32 卡，执行时需要 `w1_scale_bias` 和 `w2_scale_bias` |
| `2` | CANN MegaMoE，单独计算共享专家 | 探测 `cann_ops_transformer`，按需申请对称缓冲区 |
| `3` | MegaMoE + 共享专家融合 | 派生 `megamoe_shared_expert_fusion=True`，支持 A5 的 MXFP 和 A3 的 INT8 路径，拒绝 latent-MoE |

## 为什么存在

共享专家处理本卡词元，融合后无需为它额外分发或回收词元。路由专家仍需跨卡交换数据。要确认档位 `3` 是否生效，先看配置，再看本次前向。

输入校验把 `2` 和 `3` 都归一为 `1`，用实例字段 `_megamoe_supported` 记录包是否可用。只有 `3` 请求[共享专家融合](megamoe-shared-expert-fusion-5a99901d47e6.md)。因此日志里看到 `1`，还无法判断最终执行了哪颗算子。

前向上下文根据设备和本批请求选路。未开专家并行（EP）或 EP 只有一张卡时走 `ALLGATHER`。多卡 EP 配 LoRA 时，正常前向和探测用的空跑都提前转到 `ALLTOALL`。直接调用 LoRA 的融合路径还会遇到防御性断言。

| 硬件 | 多卡 EP、无 LoRA 时如何判断 |
| --- | --- |
| A2 / A3 | 优先检查 `use_cann_megamoe`，要求硬件支持、包可用、开关归一后为 1 且 `1 < EP ≤ 64`。否则再查 `EP ≤ 32` 的普通融合路径 |
| A5 | 选路还要检查 MegaMoE 支持状态。投机解码的草稿层量化格式不兼容时，跳过融合路径 |
| 310P | 通信策略固定使用 `ALLGATHER` |

**档位 3 还要检查共享专家本身。** A3 的路由专家可以用 W8A8 或 W4A8，共享专家须为 W8A8。混合精度还要求 CANN 接口能分别描述两组权重。若共享专家已加入[细粒度 TP 组](finegrained-tp-config-05b83fcdcf7d.md)，或有独立的输出门控，就保留单独前向，不把它并入 MegaMoE。

## 开了的代价与常见坑

| 现象 | 按校验顺序排查 |
| --- | --- |
| 传 `2` 或 `3` 却没有 MegaMoE | 缺包时保留归一后的 `1`，`3` 还会告警。普通模型可能走 `dispatch_ffn_combine`。MiniMax M3 不支持这条路径，会先触发断言 |
| 已装包却退回 0 | 检查模型维度。例如隐藏宽度须在 1024–8192 之间且为 512 的倍数，专家数须能被 EP 规模整除，每个词元选 1–16 个专家 |
| 多流共享专家重叠有时保留、有时关闭 | 逐层 SwiGLU 限幅先把融合开关清为 `0`，保留多流设置。若此时仍为 `1`，会告警并关闭 `multistream_overlap_shared_expert`。随后即使因模型不支持 MegaMoE 而退回 `0`，也不会恢复多流 |
| 已因限幅回退，`3` 仍报错 | 派生标志在共享专家校验后才清除。A2、310P 不支持此融合，带 `routed_expert_hidden_size` 的模型也不满足宽度要求，均抛 `NotImplementedError` |
| 配置分层通信或专家卸载后启动失败 | `mc2_comm_alg="hierarchy"` 与仍启用的融合路径互斥，专家卸载也会拒绝非零值 |

## 何时改用其他组合

需要多流共享专家重叠、LoRA 或分层通信时，先用 `0`。评估共享专家融合时，固定模型、EP 规模和请求批量，对比 `2` 与 `3` 的实际算子和解码延迟。这里的分支来自源码，未测量设备收益。

想逐档对比 `enable_fused_mc2` 与 `multistream_overlap_shared_expert`、`HCCL_BUFFSIZE`、`weight_nz_mode` 的互斥与依赖，可以[在推理工作台中试配与校验本参数 →](#/tools?fromPage=enable-fused-mc2-782bf6f2bf48&knob=cfg_enable_fused_mc2)，并结合[昇腾附加配置体系](../concepts/ascend-config-system.md)核对各档位约束。

## 对照源码

- `AscendConfig.enable_fused_mc2` [C1] 及派生标志 [C2]。`ascend_config.py` 第 784–798 行区分 `2` 与 `3`、探测包并归一 [C3]。
- MiniMax M3、限幅、共享专家多流和模型回退顺序见 [C4]，维度与并行条件见 [C19]。对比共享专家检查入口 [C5] 与延后清理 [C6]，分层通信见 [C7]，硬件与潜在空间宽度限制见 [C8]。
- `use_cann_megamoe` [C9]、各策略分支 [C10]、前向入口 [C11] 对应硬件能力表 [C12]。算子分派 [C13]、对称缓冲 [C14] 和共享专家参数 [C15] 决定实际执行。LoRA 断言 [C16] 与专家卸载校验 [C17] 分属不同入口。
- 共享专家权重、量化格式和旁路条件见 [C18]。官方参数表说明旧环境变量已停用 [S20]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["enable_fused_mc2"]` |
| 所属类 | `AscendConfig` |
| 类型 | `int` |
| 默认表达式 | `0` |
| 定义 | `vllm_ascend/ascend_config.py:715` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.enable_fused_mc2 in (0, 1):
    self._megamoe_supported = False
elif self.enable_fused_mc2 in (2, 3):
    self.megamoe_shared_expert_fusion = self.enable_fused_mc2 == 3
    self._megamoe_supported = importlib.util.find_spec('cann_ops_transformer') is not None
    if self.enable_fused_mc2 == 3 and (not self._megamoe_supported):
        logger.warning_once('enable_fused_mc2=3 requires the cann_ops_transformer package; MegaMoe (and its shared-expert fusion) will be disabled.')
    self.enable_fused_mc2 = 1
else:
    raise ValueError(f'enable_fused_mc2 must be one of 0, 1, 2 (MegaMoE) or 3 (MegaMoE + shared-expert fusion); got {self.enable_fused_mc2}')
````

````python
if fallback_for_swiglu_limits:
    self.enable_fused_mc2 = 0
    logger.warning_once('Disabling fused MC2 because per-layer SwiGLU limits require regular MoE.')
````

````python
if self.enable_fused_mc2 == 1 and self.multistream_overlap_shared_expert:
    self.multistream_overlap_shared_expert = False
    logger.warning_once('enable_fused_mc2 and multistream_overlap_shared_expert cannot be enabled at the same time. Setting multistream_overlap_shared_expert to False.')
````

````python
if self.enable_fused_mc2 == 1 and self._megamoe_supported and (not self._is_megamoe_supported_by_config(vc)):
    self.enable_fused_mc2 = 0
    logger.warning_once('MegaMoe is not supported for this model config; additional_config.enable_fused_mc2 will be set to 0.')
````

````python
if self.enable_fused_mc2:
    raise ValueError('fused mc2 op cannot be used with hierarchy communication. Please set additional_config.enable_fused_mc2 to 0.')
````

````python
if not hardware_profile.supports(HardwareCapability.CANN_MEGAMOE_SHARED_EXPERT_FUSION):
    raise NotImplementedError('enable_fused_mc2=3 (MegaMoe shared-expert fusion) is only supported on A5 (MXFP) or A3 (INT8); the current hardware profile does not support it. Set additional_config.enable_fused_mc2 to 0, 1, or 2.')
````

````python
if getattr(hf_text_config, 'routed_expert_hidden_size', None) is not None:
    raise NotImplementedError('enable_fused_mc2=3 (MegaMoe shared-expert fusion) does not support latent-MoE models such as Kimi K3. Set additional_config.enable_fused_mc2 to 0, 1, or 2.')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_fused_mc2` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
