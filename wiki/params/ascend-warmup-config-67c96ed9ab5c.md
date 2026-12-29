---
id: ascend-warmup-config-67c96ed9ab5c
title: ascend_warmup_config
type: param
origin: direct
evidence: C
summary: >-
  ascend_warmup_config 让首次 NZ 格式转换与权重加载重叠，其中提前预热内核的旧开关只保留解析兼容性。
aliases:
  - AscendWarmupConfig
  - additional_config.ascend_warmup_config
  - 昇腾启动预热配置
relations:
  - to: weight-nz-mode-b9cf06865b95
    kind: builds-on
    note: 权重格式策略决定是否实际发生 NZ 转换
  - to: model-runner-v2
    kind: builds-on
    note: 权重加载前后负责启动与等待预热线程
  - to: ops-and-kernels
    kind: builds-on
    note: 区分设备核编译与权重布局转换
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L735'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L264-L277'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L367-L399'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_executor/warmup/nz_warmup.py#L24-L85'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L429-L454'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L474-L486'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1095-L1097'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_executor/warmup/kernel_warmup.py#L198-L238'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/config_utils.py#L32-L50'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L181-L188'
---
## 冷启动慢在读权重，还是第一次转格式？

权重从磁盘读入后，部分矩阵还要排成 NPU 适合计算的分块布局（NZ）。如果等第一块真实权重就绪才初始化转换算子，读盘和初始化就可能串行。可以先让后台线程拿一块小矩阵试转，同时让主线程继续加载模型。

以下是配置格式示例，未在 NPU 上运行。这里让半精度权重也参与 [NZ 转换](weight-nz-mode-b9cf06865b95.md)。

```bash
vllm serve Qwen/Qwen3-8B --dtype bfloat16 \
  --additional-config '{"weight_nz_mode":2,"ascend_warmup_config":{"enable_early_nz_warmup":true}}'
```

## 事实表

| `AscendWarmupConfig` 子键 | 默认值 | 改成 `true` 后 |
| --- | --- | --- |
| `enable_early_nz_warmup` | `false` | 加载权重前尝试启动一次后台格式转换 |
| `enable_early_kernel_warmup` | `false` | 兼容旧配置，改变它不会提前编译 Triton 内核 |

省略父键等价于构造默认对象。两个子键均为布尔类型，子对象拒绝未知键，没有要求两项一起开启的校验。

## 线程在哪一步等待？

| 时点 | [模型执行器](../concepts/model-runner-v2.md)的动作 | 如何判断效果 |
| --- | --- | --- |
| 进入 `load_model` | 记录当前设备，按开关启动守护线程，同一进程避免重复启动 | 关闭时直接进入加载 |
| 加载期间 | 线程绑定同一设备，创建 `256 × 256` 的 `int8` 零矩阵，执行 `maybe_trans_nz` 并同步设备 | 转换仍服从硬件布局策略和 `weight_nz_mode`，返回原张量也可能打印完成日志 |
| 离开加载阶段 | 在 `finally` 中等待线程，加载失败也会走这里 | 最多等 600 秒，超时告警，正常收尾位于显存分析之前 |

假设读权重花 12 秒，初始化花 5 秒，且两者能完全重叠，串行的 17 秒就有机会缩到 12 秒。这只是时序示意。若权重根本不用 NZ，预热可能只增加设备同步和等待。检查 `NZ format-cast warmup skipped` 或线程失败告警，再比较相同模型、相同缓存状态下从启动到就绪的总时间。

## 为什么关掉两项仍然看到编译日志？

即时编译（JIT）另走 Worker 的 `kernel_warmup`。它读取 `kernel_config.enable_jit_warmup`，展开已登记的内核和参数组合，在捕获图之前预热。注册表为空时会提示运行期按需编译。排查 `JIT kernel warmup starting` 应沿这条路径检查。

## 对照源码

- 兼容键注释见 [C2]，子对象校验见 [C9]。
- 启停时序见 [C3]，线程、临时矩阵和超时处理见 [C4]，实际转换条件见 [C5][C6]。
- Worker 调用和 JIT 注册表处理见 [C7][C8]。
- 官方表仍描述两个后台预热任务 [S10]。实现明确将内核键标为兼容项 [!]，判断启动行为以实际调用为准。文中的重叠时间按完全并行的假设推算 [D]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["ascend_warmup_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `AscendWarmupConfig` |
| 默认表达式 | `dataclasses.field(default_factory=AscendWarmupConfig)` |
| 定义 | `vllm_ascend/ascend_config.py:735` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.ascend_warmup_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
