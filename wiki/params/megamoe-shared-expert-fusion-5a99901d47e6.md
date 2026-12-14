---
id: megamoe-shared-expert-fusion-5a99901d47e6
title: megamoe_shared_expert_fusion
type: param
origin: seed
evidence: C
summary: >-
  v0.34.0 与 main 新增的 AscendConfig 内部派生布尔标志（默认 False，不可直接配置）：由用户设置 enable_fused_mc2=3 自动推导置真，指示 Atlas A5 的 CANN MegaMoE 融合算子将共享专家一并并入算子内部执行，而非单独跑共享专家前向。
aliases:
  - AscendConfig.megamoe_shared_expert_fusion
  - additional_config.megamoe_shared_expert_fusion
  - MegaMoE 共享专家融合
  - enable_fused_mc2=3
relations:
  - to: moe-comm-dispatch
    kind: builds-on
    note: enable_fused_mc2 各档位与 MoE 分发组合算子路由逻辑在那一页，本标志对应档位 3 的共享专家并入行为
  - to: expert-parallel
    kind: builds-on
    note: TP > 1 时融合算子内部不做跨卡规约，要求搭配 enable_shared_expert_dp 复制共享专家权重
  - to: ascend-950-architecture
    kind: builds-on
    note: 严格依赖 CANN_MEGAMOE_SHARED_EXPERT_FUSION 与 MXFP 硬件能力，仅 Atlas A5（Ascend 950）支持
  - to: ascend-config-system
    kind: builds-on
    note: 源码注释标明它是从 enable_fused_mc2=3 派生的内部字段，用户应配置 enable_fused_mc2 而非手写本键
  - to: enable-fused-mc2-782bf6f2bf48
    kind: builds-on
    note: v0.34.0 与 main 下由 enable_fused_mc2=3 自动派生置真，不建议单独手写覆盖
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 用途与正确配置入口
  为什么存在: 派生链路与五道融合准入门槛
  开了的代价: 代价与互斥边界
sources:
  - 'vllm-ascend@9228f19e678b3a1a8e6a399641f87fd638901419:vllm_ascend/ascend_config.py#L719'
  - 'vllm-ascend@9228f19e:vllm_ascend/ascend_config.py#L781-L798'
  - 'vllm-ascend@9228f19e:vllm_ascend/ascend_config.py#L1069-L1072'
  - 'vllm-ascend@9228f19e:vllm_ascend/ascend_config.py#L1114-L1140'
  - 'vllm-ascend@9228f19e:vllm_ascend/ops/fused_moe/shared_experts.py#L195-L275'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L646-L672'
rawSources:
  - raw/sha256-a32318f528e820e35d2696b603125b541a63a9489e72352ceb5367f8b56b2f06.md
---
## 用途与正确配置入口

在 MoE（混合专家）模型中，**共享专家（Shared Expert）** 是不经门控路由挑选、每个 token 都固定要算的专家。判断共享专家是否真正并入 CANN **MegaMoE** 通算融合大算子，必须把三层条件分开看：**用户选档（`enable_fused_mc2 = 2` 或 `3`）**、**环境装有 `cann_ops_transformer` 且满足算子准入时实际走 MegaMoE**、以及**当前共享专家层本身是否满足并入条件**。其中 `enable_fused_mc2=2` 只让路由专家尝试走 MegaMoE，共享专家仍在算子外独立前向；`v0.34.0` 与 `main` 新增的 `enable_fused_mc2=3` 则进一步请求把共享专家的 `gate_up_proj` 与 `down_proj` 塞进 MegaMoE 的 `shared_l1_weights` / `shared_l2_weights` 槽位合并执行。

`megamoe_shared_expert_fusion` 就是 `AscendConfig` 上记录「是否请求并入共享专家」的**内部派生布尔标志**（默认 `False`）。源码注释明确标明它是内部非用户字段，**不要在 `--additional-config` 里直接手写 `megamoe_shared_expert_fusion`，正确用户入口是配置 `enable_fused_mc2: 3`**：

```bash
vllm serve /models/DeepSeek-V3-MXFP8 \
  --tensor-parallel-size 8 --enable-expert-parallel \
  --additional-config '{"enable_fused_mc2": 3, "enable_shared_expert_dp": true}'
```

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 字段性质与正确入口 | 内部派生字段（`bool = False`）；用户入口为 `enable_fused_mc2: 3` | `enable_fused_mc2=2` 派生为 `False`（独立跑共享专家），`=3` 派生为 `True` |
| 支持硬件 | 仅限 Atlas A5（`CANN_MEGAMOE_SHARED_EXPERT_FUSION`） | 在 Atlas A2 / A3 / 310P 上置真会在启动期直接抛 `NotImplementedError` |
| 模型结构硬约束 | 路由专家与共享专家须同残差宽度（非 Latent-MoE） | 含 `routed_expert_hidden_size` 的 Latent-MoE（如 Kimi K3）直接抛 `NotImplementedError` |
| 算子包依赖 | 需安装 `cann_ops_transformer` | 缺包时打印告警并将 `enable_fused_mc2` 归一为 `1`，但不清零已置真的本标志（非 A5 仍抛 `NotImplementedError`，A5 因未启用 MegaMoE 而回退） |
| 路由专家量化要求 | `W8A8MXFP`、`W4A4MXFP` 或 `W4A8MXFP` | 非 MXFP8 / MXFP4 量化类型打印提示并回退独立共享专家前向 |
| `TP > 1` 并行条件 | 须每卡持有完整共享专家权重（`enable_shared_expert_dp: true`） | 共享专家按 TP 切分且未复制时，算子内不做跨卡规约，自动回退独立前向 |
| 版本可用性 | `v0.34.0` 与 `main` 引入；`v0.30.0` 与 `v0.32.0rc` 无 | `v0.30.0` / `v0.32.0rc` 的 `enable_fused_mc2` 仅认 `0 / 1 / 2`，传 `3` 或写本键名均启动报错 |

## 派生链路与五道融合准入门槛

从配置输入到单层真正把共享专家并入 MegaMoE，源码按三步依次把关：

1. **选档与算子包探测（`_validate_user_input_ranges`）**：当 `enable_fused_mc2` 取 `2` 或 `3` 时，先按 `self.enable_fused_mc2 == 3` 赋值 `self.megamoe_shared_expert_fusion`（因此传 `=2` 会把手写的 `true` 覆写回 `False`），接着探测 `cann_ops_transformer` 包写入 `self._megamoe_supported`，再把 `self.enable_fused_mc2` 归一回 `1`。若缺该包，档位 `3` 打印一次告警关闭 MegaMoE，但 `self.megamoe_shared_expert_fusion` 此时仍保持 `True`。
2. **设备与模型结构硬报错（`_validate_megamoe_shared_expert_fusion`）**：`derive_and_validate` 中只要 `self.megamoe_shared_expert_fusion` 为真，若当前设备不支持 `CANN_MEGAMOE_SHARED_EXPERT_FUSION`（非 Atlas A5），或模型带有 `routed_expert_hidden_size`（Latent-MoE），立即抛 `NotImplementedError` 终止启动；若后续命中 `fallback_for_swiglu_limits`（含限幅 SwiGLU），则在校验完成后把 `_megamoe_supported` 与本标志一并清零。
3. **逐层回退判定（`shared_experts.py`）**：即便通过启动校验且路由专家走 `use_cann_megamoe`，每个共享专家层仍会逐项核对以下五道门槛，任一不满足仅让该层退回独立前向、不中断服务：
   - 路由专家量化类型属于 MXFP 家族（`W8A8MXFP` / `W4A4MXFP` / `W4A8MXFP`）；
   - 层上无算子外门控 `expert_gate`（如 Qwen3-Next 的输出门控）；
   - `gate_up_proj` 与 `down_proj` 均无 `bias`；
   - 共享专家与路由专家的激活函数及全部超参签名一致；
   - 当 `moe_config.tp_group.world_size > 1` 时，`self.weights_replicated` 为真（已开 `enable_shared_expert_dp`）。

## 代价与互斥边界

- **误手写内部标志的两类后果**：在 `enable_fused_mc2` 为 `0` 或 `1` 时强行手写 `"megamoe_shared_expert_fusion": true`，非 A5 设备会在启动期白白触发 `NotImplementedError`，A5 设备则因未走 MegaMoE 而空转无效；若与 `enable_fused_mc2: 2` 同传，手写值会被校验器覆写回 `False`。
- **复制共享专家权重的显存开销**：在 `TP > 1` 下，MegaMoE 内部不对共享专家做跨卡归约，必须搭配 `enable_shared_expert_dp: true` 让每卡各存完整共享专家权重（MXFP4 下还需额外分形排布缓冲），用静态权重显存换省掉独立共享专家前向与跨卡归约。

## 对照源码

- **字段声明、派生逻辑、SwiGLU 限幅回退与硬件/Latent-MoE 校验**：`9228f19e:ascend_config.py#L719, #L781-L798, #L1069-L1072, #L1114-L1140` [C1][C4]。
- **共享专家层五道准入门槛**：`9228f19e:ops/fused_moe/shared_experts.py#L195-L275` [C5]；`v0.30.0` 无此字段且 `enable_fused_mc2` 仅允许 `0/1/2` 见 `c09d3e20:ascend_config.py#L646-L672` [C6]。
- **误配行为推导**：手写本键遇 `=2` 被覆写、遇 `=0/1` 在非 A5 报错或在 A5 空转，由 `_validate_user_input_ranges` 与 `shared_experts.py` 控制流联立推导 [C2][D]。
- **待核**：尚无 Atlas A5 实机对比 `enable_fused_mc2=2` 与 `=3` 的单层微秒收益与显存增量 [!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 字段身份（不代表用户输入入口） | `AscendConfig.megamoe_shared_expert_fusion` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:719` [C1] |
| 版本 | main · 9228f19e678b3a1a8e6a399641f87fd638901419 |

字段注释：

Derived from enable_fused_mc2=3: MegaMoE runs the shared expert inside the operator instead of the separate shared-expert forward. enable_fused_mc2=2 keeps the shared expert separate. Internal flag, not user-settable.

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

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.megamoe_shared_expert_fusion` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 无 | `8b228fa5` |
| releases/v0.34.0 | 有（内部派生标志） | `7f89bbb5` |
| main | 有（内部派生标志） | `9228f19e` |
