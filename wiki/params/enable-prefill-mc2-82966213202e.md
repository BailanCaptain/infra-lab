---
id: enable-prefill-mc2-82966213202e
title: enable_prefill_mc2
type: param
origin: direct
evidence: C
summary: >-
  enable_prefill_mc2 让 MC2 按调度器的词元预算预留容量，预填充批次能否用上它仍取决于硬件、并行组和实际批量。
aliases:
  - additional_config.enable_prefill_mc2
  - AscendConfig.enable_prefill_mc2
  - 预填充 MC2 容量
relations:
  - to: moe-comm-dispatch
    kind: builds-on
    note: 运行时按硬件策略和批量选通信方式
  - to: enable-fused-mc2-782bf6f2bf48
    kind: builds-on
    note: 融合路径有独立选择条件和容量上限
  - to: expert-parallel
    kind: builds-on
    note: 专家并行组决定哪些卡参与分发与合并
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L678'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L37-L39'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L240-L303'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L326-L411'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L414-L464'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L428-L519'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L334-L338'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L900-L934'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L101-L129'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L63'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L143-L158'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L87-L97'
  - 'vllm-ascend@4fdaeb39:docs/source/tutorials/models/Qwen3.8-Flash-Next.md#L986'
---
## 长提示词为什么换了通信方式？

同一台 A3 上，解码时一个请求通常只新增少量词元，预填充却可能一次送来上千个。分发给专家的词元数超过已预留的 MC2 容量时，普通路径就可能改走 AllToAll。此时值得先算一遍容量，再决定要不要扩大。

以下是配置格式示例，未在 NPU 上运行。假设张量并行度（TP）为 4，启用[专家并行](../concepts/expert-parallel.md)，每步调度预算为 2048 个词元。

```bash
vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 4 \
  --enable-expert-parallel --max-num-batched-tokens 2048 \
  --additional-config '{"enable_prefill_mc2":true}'
```

## 事实表

| 项 | 取值与作用 |
| --- | --- |
| 入口 | `--additional-config` 顶层布尔键，默认 `false` |
| `false` | 优先参考图捕获规模，无捕获尺寸时用最大请求数乘统一解码查询长度。小预填充批次仍可能命中 MC2 |
| `true` | 以 `max_num_batched_tokens` 为起点，有预填充上下文并行时换算为本卡分析预算 |
| CANN MegaMoE | 即使本键关闭也按调度预算准备对称缓冲区。它不能逐步换用另一套权重布局 |

## 容量怎么从 2048 算到每卡 512？

执行器初始化时计算一次容量。先把预算除以 TP 并向上取整，再按每卡上限截断，最后乘回 TP。普通 MC2 和 `dispatch_ffn_combine` 每卡上限都是 512，MegaMoE 分支为 16384。官方对普通路径建议把调度上限控制在 `TP × 512` 以内。

延续示例，假设没有上下文并行或投机解码。普通 MC2 每卡预留 `2048 ÷ 4 = 512`，总容量为 2048。即使把预算提高到 4096，总容量也仍为 2048。关闭开关时若使用分开的捕获尺寸，代码会比较预填充与目标模型解码的捕获上限，单独增大草稿图不会直接抬高门槛。

## 容量够了，还要过哪些条件？

若有跨数据并行组的词元统计，前向选择器取其中最大值来比较容量。稠密模型不选专家通信。未开专家并行（EP）或组内只有一卡时走 AllGather。多卡 EP 配 LoRA 时走 AllToAll。其余批次先检查[融合路径](enable-fused-mc2-782bf6f2bf48.md)，本键本身不会打开融合算子。A2、A3 的 CANN MegaMoE 路径还要求硬件能力、有效融合开关、无 LoRA 且 EP 规模在 2 至 64 之间。普通融合分支检查 EP 规模不超过 32。A5 的融合分支另查 MegaMoE 支持和草稿量化类型。以下按未命中融合分支的普通路径比较。

| 设备 | 批次在容量内 | 超出容量 |
| --- | --- | --- |
| A2 | EP 规模至少 16，且总专家数除以 EP 规模向下取整后不超过 24才用 MC2，否则 AllGather | AllGather |
| A3 | MC2 | AllToAll |
| A5 | EP 规模大于 1 时用 MC2 | EP 规模不超过每词元选中的专家数时用 AllGather，否则 AllToAll |
| 310P | AllGather | AllGather |

排查时把调试日志中的 `num_tokens`、`mc2_capacity` 和 `method` 放在一起看。启动分析批量大于容量、且容量边界能选中 MC2 或融合 MC2 时，执行器还会额外跑一次模拟前向预留 HCCL 通信缓冲。扩大容量时要同时观察启动阶段显存和真实预填充耗时。

## 对照源码

- 每卡上限见 [C2]。预算来源、捕获尺寸和取整见 [C3]，本卡预算换算见 [C9]，调度建议见 [S10]。
- A2、A3、A5 策略与映射见 [C4]，公共判断和日志见 [C5]，设备选择见 [C6]。
- 初始化与显存分析时的额外前向见 [C7][C8]。
- 跨副本取最大值见 [C11]，CANN MegaMoE 的条件见 [C12]。官方预填充示例同时开启本键、关闭融合算子 [S13]。文中按 TP 为 4 且没有上下文切分计算容量 [D]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["enable_prefill_mc2"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:678` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_prefill_mc2` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
