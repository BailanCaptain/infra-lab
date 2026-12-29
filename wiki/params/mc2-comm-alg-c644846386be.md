---
id: mc2-comm-alg-c644846386be
title: mc2_comm_alg
type: param
origin: direct
evidence: C
summary: >-
  mc2_comm_alg 选择 MC2 分发和合并词元时使用的通信算法，分层通信还要求硬件支持、专家数不超过 512 且关闭融合 MC2。
aliases:
  - additional_config.mc2_comm_alg
  - AscendConfig.mc2_comm_alg
  - MC2 通信算法
relations:
  - to: moe-comm-dispatch
    kind: builds-on
    note: 先按批次选择通信路径才会调用对应算子
  - to: large-scale-ep
    kind: builds-on
    note: 跨卡专家分发与回收的拓扑成本
  - to: enable-fused-mc2-782bf6f2bf48
    kind: builds-on
    note: 分层算法与融合算子互斥
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L712'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1086-L1112'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1442-L1451'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L381-L564'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/token_dispatcher.py#L115-L150'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/token_dispatcher.py#L183-L251'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/token_dispatcher.py#L310-L352'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1460-L1477'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L432-L462'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L62'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2111-L2133'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/config_utils.py#L38-L50'
---
## 已经选了 MC2，还能改什么？

混合专家模型先把词元发给持有目标专家的卡（dispatch），算完再把结果送回并按路由权重合并（combine）。在[通信路径](../concepts/moe-comm-dispatch.md)确实选中普通 MC2 的批次里，可以让这两步使用同一套分层通信算法。

下面演示在 A3 上指定分层通信的配置格式，未在 NPU 上运行。迁移旧配置时删掉已移除的 `enable_mc2_hierarchy_comm`，用字符串选择算法。

```bash
vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 8 \
  --enable-expert-parallel \
  --additional-config '{"mc2_comm_alg":"hierarchy","enable_fused_mc2":0}'
```

## 事实表

| 顶层键 `mc2_comm_alg` 的值 | 传给算子的 `comm_alg` | 硬件与边界 |
| --- | --- | --- |
| `""`（默认） | 空串 | 交给算子选择，不能写成 `"auto"` |
| `"fullmesh"` | 通常原样传入，A3 转成 `"fullmesh_v1"` | 全连接通信，`fullmesh_v1` 只在内部使用 |
| `"fullmesh_v2"` | `"fullmesh_v2"` | 要求 `MC2_FULLMESH_V2_COMM`，当前只有 A3 |
| `"hierarchy"` | `"hierarchy"` | A2、A3、A5 支持分层通信，310P 不提供这项能力 |

## 分层通信为什么会改变批次对齐？

普通路径在允许跳过数据并行组同步时，可以传入非零的全局批量上限，让各卡处理不同数量的词元。分层算子要求各卡对齐。运行时保留跨卡同步和填充，传 `global_bs=0`，用掩码标明真实词元。分发时还会把路由权重转为 `float32` 作为 `expert_scales` 传入。

例如两卡分别有 100 和 60 个词元，若只按较长一侧对齐，第二卡就有 40 个填充位置。负载越不均，越应连同同步等待和填充成本一起比较整步耗时。

## 启动失败和运行时没命中怎么区分？

| 现象 | 核对顺序 |
| --- | --- |
| 算法值被拒绝 | 检查四个合法字符串与旧布尔键。普通启动路径会拒绝未知顶层键 |
| `NotImplementedError` | 检查所选硬件是否提供分层或第二版全连接能力 |
| 分层校验抛 `ValueError` | 先看模型总专家数是否大于 512，再看派生后的 [enable_fused_mc2](enable-fused-mc2-782bf6f2bf48.md) 是否非零 |
| 启动成功但没有相应算子 | 看 `MoE comm method selected`。若当前批次走 AllGather 或 AllToAll，分发器就没有机会使用这个值 |

## 对照源码

- 能力、专家数和互斥检查见 [C2]。A3 名称转换见 [C3]，设备能力表见 [C4]，官方取值说明见 [S10]。
- 分发器保存算法并确定批量模式 [C5]，分发与合并分别传参 [C6][C7]。跨卡同步条件见 [C8]，路径选择见 [C9]。
- 工厂对未知顶层键的处理及默认校验策略见 [C11][C12]。
- 两卡只按较长一侧补齐是示例假设 [A]，40 行来自两侧长度之差 [D]。迁移时须删除旧键 [!]，不要把内部的 `fullmesh_v1` 当成可填选项。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["mc2_comm_alg"]` |
| 所属类 | `AscendConfig` |
| 类型 | `Literal['', 'fullmesh', 'hierarchy', 'fullmesh_v2']` |
| 默认表达式 | `''` |
| 定义 | `vllm_ascend/ascend_config.py:712` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.mc2_comm_alg == 'fullmesh_v2' and (not hardware_profile.supports(HardwareCapability.MC2_FULLMESH_V2_COMM)):
    raise NotImplementedError("mc2_comm_alg == 'fullmesh_v2' is not supported by the current hardware profile.")
````

````python
if not hardware_profile.supports(HardwareCapability.MC2_HIERARCHY_COMM):
    raise NotImplementedError("mc2_comm_alg == 'hierarchy' is not supported by the current hardware profile.")
````

````python
if num_experts > 512:
    raise ValueError(f"mc2_comm_alg == 'hierarchy' supports at most 512 experts, but got {num_experts} experts.")
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.mc2_comm_alg` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
