---
id: kv-trace-7927dd9521ca
title: kv_trace
type: param
origin: direct
evidence: C
summary: >-
  kv_trace 在 v0.34.0 核对请求的 KV 读写地址，切换到 main 时必须从启动配置中删掉整个键。
aliases:
  - KVTraceConfig
  - additional_config.kv_trace
  - KV 地址追踪
relations:
  - to: block-table
    kind: builds-on
    note: 块表把请求内位置映射到缓存物理块
  - to: model-runner-v2
    kind: builds-on
    note: 执行器绑定调度结果并检查每步访问计划
  - to: kv-pool-range-debug-83e8b165addd
    kind: builds-on
    note: 区分执行计划核对与 KV 池地址范围诊断
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L681'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/kv_trace/kv_trace_config.py#L12-L25'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L359-L361'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L653-L658'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/kv_trace/kv_trace_runner.py#L21-L123'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/kv_trace/kv_trace_runtime.py#L293-L300'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/kv_trace/kv_trace_runtime.py#L69-L105'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/kv_trace/kv_trace_runtime.py#L106-L150'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/kv_trace/kv_trace_runtime.py#L196-L275'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/kv_trace/kv_trace_plan.py#L157-L241'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/kv_trace/kv_trace_connector.py#L12-L44'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/config_utils.py#L32-L50'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/kv_trace.md#L13-L27'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/kv_trace.md#L94-L106'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/kv_trace.md#L125-L140'
---
## 这次解码写到了分给它的块吗？

假设调度器分给请求的物理块号是 7，每块放 16 个词元，块内偏移为 3。按[块表](../concepts/block-table.md)推算，写入位置应是 `7 × 16 + 3 = 115`。若执行器交给注意力算子的槽位是 116，即使它仍在显存范围内，也值得检查这一步的调度绑定。

下面只演示 `releases/v0.34.0` 的配置格式，未在 NPU 上运行。先保留日志，便于把首条异常与请求 ID 对上。

```bash
vllm serve Qwen/Qwen3-8B \
  --additional-config '{"kv_trace":{"enabled":true,"action":"log"}}'
```

## 事实表

| 项 | 取值与后果 |
| --- | --- |
| `kv_trace` | 基线接收字典，省略时构造 `KVTraceConfig()`，未知子键会报错 |
| `enabled` | `StrictBool`，默认 `false`，请传 JSON 布尔值，字符串 `"true"` 和数字 `1` 都不合法 |
| `action` | 仅接受 `"log"`（默认）或 `"raise"`，单改动作不会启动追踪 |
| 迁移到 `main` | 已移除该字段。通常连 `{"kv_trace":{"enabled":false}}` 也会在启动时触发 `extra="forbid"` 的 `ValidationError`。若能发现 `vllm_omni`，工厂会告警并过滤未知顶层键，同样没有追踪功能 |

## 怎样读第一条异常？

[模型执行器](../concepts/model-runner-v2.md)安装观察器后，把调度结果里的请求与物理块绑定，再按缓存组核对本次前向使用的元数据。更新请求时记录块清零和复制的返回边界。图捕获期间跳过元数据拷贝，真实执行时再检查。

| 证据 | 首先核对 |
| --- | --- |
| `v2_batch_request_mismatch` | 注意力批次里的请求 ID 是否重复，集合是否与调度结果一致 |
| `write_target_mismatch` | 对比预期槽位与 `slot_mapping`，检查新词元偏移和填充位 |
| `read_length_mismatch` 或 `read_target_mismatch` | 分别核对可读序列长度、有效块表前缀 |
| `kv_trace.boundary` | 连接器输入与输出可辅助定位交接时点，不能据此证明 KV 数值正确 |
| `check skipped` | 调试日志表明检查缺少元数据等条件，该次检查没有结论 |

`log` 会按请求、块和原因等信息去重并记录违规。`raise` 会记住首次违规，在检查点抛出 `KVTraceError` 阻止输出，已经提交给设备的写入不会回滚，复用前需要重启 Worker。异步调度、无 KV 传输、非池化、张量和流水线并行度均为 1 且有采样接口时，检查可以延后到取结果等边界，所以报错位置可能晚于出错的那一步。

## 哪些请求不能拿来复现？

启用后，编码器解码器模型、投机解码、上下文并行、双批次重叠（DBO）会在配置追踪器时被拒绝。缓存还须有 `head_size`，不带滑窗，压缩比为 1，且不能是环形缓冲。块管理器、块表与注意力内核的块大小还须一致。官方硬件验证仅覆盖稠密模型单卡生成，多卡或多头潜在注意力路径需另验。即使用 `log` 也不能绕过这些检查。快照、同步与日志会影响延迟，定位时宜缩小请求集。

## 对照源码

- 严格布尔值和未知键策略见 [C2][C12]。执行器安装及配置见 [C3][C4]，方法包装与按需创建见 [C5][C6]。
- 违规记录、执行限制与输出拦截见 [C7][C8][C9]。槽位与读范围核对见 [C10]，连接器边界见 [C11]。
- 官方验证范围见 [S13]，日志与违规后已提交写入的边界见 [S14]，异步检查和连接器证据的限制见 [S15]。槽位 115 为块号与偏移的示意推导 [D]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["kv_trace"]` |
| 所属类 | `AscendConfig` |
| 类型 | `KVTraceConfig` |
| 默认表达式 | `dataclasses.field(default_factory=KVTraceConfig)` |
| 定义 | `vllm_ascend/ascend_config.py:681` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.kv_trace` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 无 | `d9945916` |
