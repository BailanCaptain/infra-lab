---
id: enable-shared-expert-dp-e8a35741ca23
title: enable_shared_expert_dp
type: param
origin: direct
evidence: C
summary: >-
  enable_shared_expert_dp 让各卡保存完整的共享专家权重并分担不同词元，只有开启专家并行且张量并行度大于 1 才会生效。
aliases:
  - additional_config.enable_shared_expert_dp
  - AscendConfig.enable_shared_expert_dp
  - 共享专家数据并行
relations:
  - to: expert-parallel
    kind: builds-on
    note: 共享专家与按路由分派的专家有不同的权重布局
  - to: tensor-parallel
    kind: builds-on
    note: 全局张量并行组决定词元切片的份数
  - to: finegrained-tp-config-05b83fcdcf7d
    kind: builds-on
    note: 共享专家细粒度切分与复制互斥
  - to: megamoe-shared-expert-fusion-5a99901d47e6
    kind: builds-on
    note: 融合共享专家要求每卡具有完整权重
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L755'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L839-L874'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1102-L1144'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/linear_op.py#L457-L469'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L155-L169'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L810-L861'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L999-L1018'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1179-L1182'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1536-L1557'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L199-L222'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L293-L306'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1668-L1682'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_model_runner.py#L24-L35'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L55'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/Fine_grained_TP.md#L331-L337'
---
## 同一组共享专家，四张卡怎样分工？

在带共享专家的混合专家模型里，每个词元除了去路由选中的专家，还要经过共享分支。四张卡可以各持四分之一的矩阵、共同算完所有词元，也可以各存完整矩阵、各算一部分词元。后一种方式会多占权重显存，但输入已经按词元切好时，可以就地计算。

以下是配置格式示例，未在 NPU 上运行。

```bash
vllm serve /models/DeepSeek-V2-Lite --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --additional-config '{"enable_shared_expert_dp":true}'
```

## 事实表

| 项 | 取值与条件 |
| --- | --- |
| 入口 | `--additional-config` 顶层布尔键，默认 `false` |
| 生效值 | 用户开关为真、开启[专家并行](../concepts/expert-parallel.md)（EP）、全局[张量并行](../concepts/tensor-parallel.md)度（TP）大于 1，缺一项就派生为 `false` |
| 分工范围 | 在物理 TP 组内复制共享专家权重，不要求额外增大服务的 `data_parallel_size`，也不会给没有共享专家的模型添加专家 |
| 序列并行 | `enable_sp()` 判断输入是否按序列切分，复制权重单独判断。两者任一开启都可能需要把词元数补齐到 TP 的倍数 |

## 用 10 个词元看输入和输出

假设物理 TP 为 4，未启用细粒度切分。序列并行（SP）决定进入共享分支时各卡拿到哪些行，复制开关决定各卡有没有完整权重。

| SP | 有效复制开关 | 共享分支的动作 |
| --- | --- | --- |
| 关 | 关 | 普通 TP，各卡用权重分片处理完整输入 |
| 关 | 开 | 将 10 行补成 12 行，每卡取 3 行，计算后全收集并裁掉末尾 2 行 |
| 开 | 关 | 先收集各卡输入，再用分片权重计算，最后归约并切回本卡的行 |
| 开 | 开 | 各卡直接用完整权重处理已分好的行，省去共享分支的这一对收集与归约切分 |

EP 会让路由专家看到的局部 TP 尺寸变成 1。查共享分支时要看物理 TP 组。若一块可均分的共享矩阵共占 400 MiB，四卡切分每卡约 100 MiB，复制后每卡要放 400 MiB。这个示意只计算该矩阵，其他权重和临时缓冲另计。

## 为什么派生为关闭还会报冲突？

- [细粒度 TP](finegrained-tp-config-05b83fcdcf7d.md) 的 `shared_expert_tensor_parallel_size > 1` 要求全局 TP 为 1，但校验器还会读原始字典。即使派生值已经变成 `false`，原始值为真仍触发 `ValueError`。选细粒度切分时删掉复制键。
- `mix_placement` 检查的是生效后的复制或共享专家多流重叠开关，任一开启就报错。
- [MegaMoE 共享专家融合](megamoe-shared-expert-fusion-5a99901d47e6.md)要求每卡有完整权重。物理 TP 大于 1 时仅开 SP 仍会保留单独前向，开启复制后还要满足模式、设备和算子条件。

## 对照源码

- 派生条件见 [C2]，SP 判断及补齐见 [C3]，图尺寸和无图执行时的调用见 [C12][C13]。
- 线性层选择及权重复制标志见 [C4][C5]，布局选择、分行与收集见 [C6][C7]。
- 混合放置与细粒度校验分别见 [C8][C9]。融合入口与权重条件见 [C10][C11]。
- 官方配置说明区分 SP 与复制 [S14]，细粒度方案明确要求关闭复制 [S15]。10 行补齐和每卡矩阵开销按均分推算 [D]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["enable_shared_expert_dp"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:755` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.mix_placement:
    if self.enable_shared_expert_dp or self.multistream_overlap_shared_expert:
        raise ValueError('Mix placement is not supported with shared expert DP or multistream overlap.')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_shared_expert_dp` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
