---
id: npu-op-timeout-seconds-b0b26172f243
title: npu_op_timeout_seconds
type: param
origin: seed
evidence: C
summary: >-
  在两个固定快照中，只有 main 提供 npu_op_timeout_seconds。开启容错后，它用同一个秒数设置 NPU 算子与 HCCL 集合通信的超时，默认 60 秒。
aliases:
  - additional_config.npu_op_timeout_seconds
  - AscendConfig.npu_op_timeout_seconds
  - operator_timeout_ms
  - NPU 算子容错超时
  - 容错通信超时
relations:
  - to: inference-capacity-and-reliability
    kind: builds-on
    note: 集群高可用、异常检测与故障恢复整体策略在那一页讲，本页聚焦昇腾容错后端的 NPU 算子与 HCCL 超时联动参数
  - to: ascend-runtime-and-tuning
    kind: builds-on
    note: HCCL 超时环境变量与 TASK_QUEUE_ENABLE 等运行期开关的常规行为在那一页讲
  - to: ascend-config-system
    kind: builds-on
    note: 属于 AscendConfig 顶层整数字段，在 derive_and_validate 中随 enable_fault_tolerance 触发下限校验
verified: [main]
updated: '2026-12-29'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 超时联动机制与三层覆盖链
  开了的代价: 生产边界与防坑速查表
sources:
  - 'vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/ascend_config.py#L748'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L745-L748'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L1096-L1103'
  - 'vllm-ascend@d9945916:vllm_ascend/platform.py#L629-L659'
  - 'vllm-ascend@d9945916:vllm_ascend/worker/worker.py#L555-L611'
  - 'vllm-ascend@d9945916:docs/source/user_guide/configuration/additional_config.md#L79'
  - 'vllm@65ada0c4:vllm/config/parallel.py#L626-L634'
  - 'vllm@65ada0c4:vllm/config/parallel.py#L690-L695'
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

先核对镜像提交。`releases/v0.34.0` 的固定快照 `4fdaeb39` 没有这个字段。上游后来通过 `3ef0bcbe`（PR #24398）将容错功能回迁到该分支，分支名相同的镜像也可能支持不同的参数。下文依据 `main` 的 `d9945916`。

以下示例只展示 DP 与 EP 容错部署中 rank 0 的参数，其他进程需配套启动。

```bash
# 在 DP+EP 容错部署中把 NPU 算子与 HCCL 超时调短为 30 秒
vllm serve /models/Qwen3-30B-A3B \
  --data-parallel-size 2 \
  --data-parallel-rank 0 \
  --data-parallel-external-lb \
  --enable-expert-parallel \
  --enable-fault-tolerance \
  --additional-config '{"npu_op_timeout_seconds": 30}'
```

上述配置会把 `HCCL_EXEC_TIMEOUT` 设为 `30` 秒、`HCCL_EVENT_TIMEOUT` 设为 `31` 秒，并在 Worker 初始化 NPU 设备时下发 `torch.npu.set_op_timeout_ms(30000)`。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"npu_op_timeout_seconds": <int>}'` | 整数秒，默认 `60`；开启容错时必须 `>= 1` |
| 生效前提 | 必须同时开启 `--enable-fault-tolerance` | 未开启容错时，下限校验、环境变量覆盖与 `set_op_timeout_ms` 均不执行 |
| HCCL 联动覆盖 | `HCCL_EXEC_TIMEOUT=T`，`HCCL_EVENT_TIMEOUT=T+1` | 内层集合执行比外层事件等待早 1 秒超时；会覆盖用户预先导出的同名环境变量并打告警 |
| Worker 设备下发 | `torch.npu.set_op_timeout_ms(T * 1000)` | 在 `NPUWorker._init_device` 绑定设备并取当前流后生效 |
| 通信环境 | 强制 `TASK_QUEUE_ENABLE=0`；`TP > 1` 时强制 `TORCH_HCCL_ASYNC_ERROR_HANDLING=0` | 防止 Model Runner V2 任务队列卡死，也防止 HCCL 异步报错在容错恢复前直接杀掉进程 |
| 硬件限制提醒 | Ascend 950（A5）暂不支持容错缩容 | 开启容错在 950 上会打印一次性告警（`Fault-tolerant scale-down is not supported on Ascend 950 (A5)`） |

## 超时联动机制与三层覆盖链

1. **先检查秒数。** 开启容错后，`T < 1` 会触发 `ValueError`。HCCL 将 0 解释为永不超时，无法据此发现挂起的通信。
2. **在绑定设备前改写进程环境。** 现有的 HCCL 超时变量会触发告警，随后平台用 `T` 和 `T+1` 覆盖它们，给内层执行超时留出先于外层等待返回的机会。
3. **在绑定设备后换算单位。** Worker 取得当前 NPU 流，把秒数乘以 1000 后交给 `set_op_timeout_ms`。该阈值约束单次操作，不能用它推算整次请求或故障恢复的总时长。

## 生产边界与防坑速查表

| 现象 | 首先核对 |
| --- | --- |
| 修改 `operator_timeout_ms` 没有效果 | `main` 虽声明这个相邻字段，容错下发路径读取的是 `npu_op_timeout_seconds`，单位为秒 |
| 设置秒数却没有覆盖环境 | 检查是否启用 `--enable-fault-tolerance`。配套 vLLM 要求单个 API 服务进程 |
| 正常长任务触发超时 | 从默认 60 秒开始，按最慢预填充算子与集合通信耗时留出余量，避免只看平均解码延迟 |
| 期望故障后缩容 | Ascend 950 会打印一次不支持容错缩容的告警，调长超时无法改变设备支持范围 |

## 对照源码

- `main` 的字段定义 [C1]、相邻毫秒字段 [C2]、秒数下限和 Ascend 950 告警 [C3]。官方参数表列出单位和默认值 [S6]。
- `apply_fault_tolerance_comm_settings` 覆盖进程环境 [C4]，`NPUWorker._init_device` 在绑定设备后设置算子超时 [C5]。配套 vLLM 的容错开关 [C7] 与 API 进程数检查 [C8] 独立生效。
- 固定基线按完整 `AscendConfig` 字段扫描核对。未进行多节点故障注入或恢复计时。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["npu_op_timeout_seconds"]` |
| 所属类 | `AscendConfig` |
| 类型 | `int` |
| 默认表达式 | `60` |
| 定义 | `vllm_ascend/ascend_config.py:748` [C1] |
| 版本 | main · d99459164dddfb6115d7ec6b07fe476a77706a92 |

字段注释：

NPU operator execution timeout in seconds (default: 60; values below 1 are invalid).

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if vc.parallel_config.enable_fault_tolerance and self.npu_op_timeout_seconds < 1:
    raise ValueError(f'npu_op_timeout_seconds must be an integer of at least 1 second, got {self.npu_op_timeout_seconds}')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.npu_op_timeout_seconds` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 无 | `4fdaeb39` |
| main | 有 | `d9945916` |
