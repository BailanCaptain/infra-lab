---
id: npu-op-timeout-seconds-b0b26172f243
title: npu_op_timeout_seconds
type: param
origin: seed
evidence: C
summary: >-
  main 分支起新增的 NPU 算子与集合通信超时秒数（int，默认 60，下限 1）；仅在开启 --enable-fault-tolerance 容错模式时生效，联动下发 torch.npu.set_op_timeout_ms(T×1000) 并覆盖 HCCL_EXEC_TIMEOUT=T 与 HCCL_EVENT_TIMEOUT=T+1。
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
verified:
  - releases/v0.30.0
updated: '2026-12-06'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 超时联动机制与三层覆盖链
  开了的代价: 生产边界与防坑速查表
sources:
  - >-
    vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/ascend_config.py#L748
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L745-L749'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L1096-L1103'
  - 'vllm-ascend@d9945916:vllm_ascend/platform.py#L629-L660'
  - 'vllm-ascend@d9945916:vllm_ascend/worker/worker.py#L555-L613'
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/configuration/additional_config.md#L79
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

`npu_op_timeout_seconds` 用于在开启上游容错模式（`--enable-fault-tolerance`）时，**给单个 NPU 算子执行和 HCCL 集合通信设定统一的有限超时上限（单位：秒，默认 `60`）**。在 DP + EP 等多卡 MoE 集群中，一旦某个数据并行（DP）Rank 异常掉线，存活节点上的 All-to-All / All-Reduce 集合通信如果不设超时就会无限期挂死；这个参数把 NPU 算子超时与 HCCL 通信超时收敛到同一个可控时间窗，确保故障能及时报错并进入重试或降级缩容流程。

它是随昇腾 NPU 容错后端新增的 `--additional-config` 顶层整数参数（在本知识库固定快照 `releases/v0.30.0` / `releases/v0.32.0rc` / `releases/v0.34.0@4fdaeb39` 中均尚无此字段，主线 `main@d9945916` 已合入；注意上游 `releases/v0.34.0` 分支已于后续提交 `3ef0bcbe`［PR `#24398`］回迁容错与本参数，`v0.34.0` 用户须先核对部署镜像/提交是否包含该回迁后再启用）。仅当同时传入 `--enable-fault-tolerance` 时生效：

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
| 生效前提 | 必须同时开启 `--enable-fault-tolerance` | 未开启容错时，校验、环境变量覆盖与 `set_op_timeout_ms` 均不执行 |
| HCCL 联动覆盖 | `HCCL_EXEC_TIMEOUT=T`，`HCCL_EVENT_TIMEOUT=T+1` | 内层集合执行超时严格小于外层事件等待超时 `1` 秒；会覆盖用户预先导出的同名环境变量并打告警 |
| Worker 设备下发 | `torch.npu.set_op_timeout_ms(T * 1000)` | 在 `NPUWorker.init_device` 绑定设备并取当前流后生效 |
| 同行附带动作 | 强制 `TASK_QUEUE_ENABLE=0`；`TP > 1` 时强制 `TORCH_HCCL_ASYNC_ERROR_HANDLING=0` | 防止 Model Runner V2 任务队列卡死，也防止 HCCL 异步报错在容错恢复前直接杀掉进程 |
| 硬件限制提醒 | Ascend 950（A5）暂不支持容错缩容 | 开启容错在 950 上会打印一次性告警（`Fault-tolerant scale-down is not supported on Ascend 950 (A5)`） |
| 版本可用性 | `main@d9945916` 已合入（本库固定快照 `v0.30.0` / `v0.32.0rc` / `v0.34.0@4fdaeb39` 尚无；上游 `releases/v0.34.0` 已于 `3ef0bcbe`［PR `#24398`］回迁） | 在未含该提交的旧版本或旧镜像中传此键会触发 `extra="forbid"` 启动报错 |

## 超时联动机制与三层覆盖链

当 `--enable-fault-tolerance` 开启后，`npu_op_timeout_seconds`（记为 `T`）沿着以下三步依次落地，不依赖用户手工协调三处独立超时：

1. **配置校验期（`AscendConfig.derive_and_validate`）**：检查 `npu_op_timeout_seconds >= 1`。之所以明确禁止 `0`，是因为 HCCL 把 `0` 视为“永不超时”，会彻底破坏容错检测。
2. **通信环境准备期（`NPUPlatform.apply_fault_tolerance_comm_settings`）**：由 Worker 初始化路径调用，先强制把 `TASK_QUEUE_ENABLE` 设为 `0`（并在 `TP > 1` 时把 `TORCH_HCCL_ASYNC_ERROR_HANDLING` 设为 `0`），再读取 `npu_op_timeout_seconds` 并覆写 `HCCL_EXEC_TIMEOUT = str(T)` 与 `HCCL_EVENT_TIMEOUT = str(T + 1)`。若进程环境中原本已设置这两个变量，会先输出 warning 日志再覆盖。
3. **设备流绑定期（`NPUWorker.init_device`）**：完成 `torch.npu.set_device(device)` 并获取 `torch.npu.current_stream()` 后，调用 `torch.npu.set_op_timeout_ms(T * 1000)`，把秒级配置同步到底层 NPU 算子执行超时。

## 生产边界与防坑速查表

| 危害等级 | 触发条件 | 实际后果 | 应对方式 |
| --- | --- | --- | --- |
| 静默失效（高风险误配） | 误配 `additional_config.operator_timeout_ms` 试图调整容错超时 | `main` 源码中虽在相邻行声明了 `operator_timeout_ms: int = 0`，但全仓无任何运行时读取点，修改它**完全不生效** | 务必使用 `npu_op_timeout_seconds`（单位为秒） |
| 静默覆盖 | 开启 `--enable-fault-tolerance` 时同时通过环境变量手写了 `HCCL_EXEC_TIMEOUT` 或 `HCCL_EVENT_TIMEOUT` | 平台启动期会打印 warning 并直接用 `T` 和 `T+1` 覆盖环境变量；同时还会强制 `TASK_QUEUE_ENABLE=0` | 容错模式下统一通过 `npu_op_timeout_seconds` 控制超时，不要再用旧环境变量双头配置 |
| 静默失效 | 只配了 `npu_op_timeout_seconds`，忘记加 `--enable-fault-tolerance` | 参数被接受但不会触发下限检查、不会改写 HCCL 超时，也不会调用 `set_op_timeout_ms` | 确认命令行显式开启 `--enable-fault-tolerance` |
| 运行期误触发 | 在超长上下文首次预填充或冷编译耗时超过 `T` 秒的场景下把 `npu_op_timeout_seconds` 设得过小 | 正常长耗时算子或集合通信被误判超时并触发容错中断 | 结合单步最慢 Prefill / 通信耗时留足余量，先从默认 `60` 秒起步压测 |
| 启动期硬拦截 | 开启 `--enable-fault-tolerance` 时传入 `npu_op_timeout_seconds <= 0` | `derive_and_validate` 直接抛 `ValueError` | 必须传入 `>= 1` 的正整数 |

## 对照源码

- **字段定义与下限校验**：`AscendConfig.npu_op_timeout_seconds: int = 60`（及相邻未读取字段 `operator_timeout_ms: int = 0`）见 `ascend_config.py#L745-L749` [C1][C2]；`< 1` 拒收校验与 Ascend 950 容错缩容一次性告警见 `ascend_config.py#L1096-L1103` [C3]。
- **HCCL 环境变量覆盖与设备超时下发**：`NPUPlatform.apply_fault_tolerance_comm_settings`（强制 `TASK_QUEUE_ENABLE=0`、`TORCH_HCCL_ASYNC_ERROR_HANDLING=0`、`HCCL_EXEC_TIMEOUT=T`、`HCCL_EVENT_TIMEOUT=T+1`）见 `platform.py#L629-L660` [C4]；Worker 侧调用与 `torch.npu.set_op_timeout_ms(npu_op_timeout_seconds * 1000)` 见 `worker.py#L555-L613` [C5]。
- **官方文档**：`additional_config.md#L79` [S6]。
- **待核**：尚缺本工作区多节点容错故障注入下不同 `npu_op_timeout_seconds` 的端到端恢复耗时实测数据 [D][!]。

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
| main | 有 | `d9945916` |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 无 | `8b228fa5` |
| releases/v0.34.0 | 无 | `4fdaeb39` |
