---
id: runtime-config-abb228bbf148
title: runtime_config
type: param
origin: seed
evidence: C
summary: >-
  runtime_config 决定 Runtime Guard 启动时写入 JSON 的初始内容，包括检测器、转储、日志和指标设置。配套参数 runtime_config_path 单独指定文件位置。
aliases:
  - RuntimeConfig
  - Runtime Guard 配置
  - additional_config.runtime_config
  - runtime_config.json
relations:
  - to: msprobe-accuracy-debug
    kind: builds-on
    note: 在线异常检测与手动水位线 KV/张量 dump 用于线上定位偶发精度或数值异常，离线算子比对见那一页
  - to: ascend-config-system
    kind: builds-on
    note: >-
      由 init_ascend_config 在构造 AscendConfig 前从 additional_config 剥离并解析为
      RuntimeConfig 实例
verified: [releases/v0.34.0]
updated: '2026-12-29'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 关联路径键与六大配置分区
  开了的代价: 代价与互斥边界
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L711'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L708-L711'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2053-L2065'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2088-L2132'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/__init__.py#L70-L115'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/config.py#L589-L695'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/runtime_config.md#L1-L46'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/runtime_guard.md#L11-L58'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/config.py#L705-L744'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/dist.py#L189-L207'
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

启动服务时，`runtime_config` 会把传入的子字典覆盖到内置默认值上，并由每个推理引擎核心（`EngineCore`）的主工作进程（Leader Worker）写出运行期可读的 `runtime_config.json` 文件。遇到偶发乱码、数值溢出或长尾延迟时，如果启动时已打开[热重载](runtime-config-hot-reload-9c9ab794933a.md)，就可以通过这份文件临时调高日志级别或触发张量转储。

它位于 `--additional-config` 顶层（默认 `None`），仅在服务拉起阶段做一次初始覆盖：

```bash
vllm serve /models/Qwen3-30B-A3B \
  --tensor-parallel-size 4 --enable-expert-parallel \
  --additional-config '{
    "runtime_config_path": "/data/runtime/config/runtime_config.json",
    "runtime_config_hot_reload": true,
    "runtime_config": {
      "ascend_log": {"modules": {"vllm": "INFO"}},
      "metrics": {"level": "basic"}
    }
  }'
```

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"runtime_config": {...}}'` | 除 `null` 外，传入非字典（如列表、字符串或布尔值）在启动期直接抛 `ValueError` |
| 关联路径键 | [`runtime_config_path`](runtime-config-path-e23e596c2a2e.md)（默认 `None`） | 省略时默认落盘到 `<cwd>/runtime/config/runtime_config.json` |
| 启动覆写语义 | `内置默认 <- runtime_config 覆盖层`，并**覆写**已有 JSON 文件 | 启动前手工改过磁盘 JSON 但未写进 `runtime_config` 的内容会在拉起时被刷掉 |
| 运行时对象类型 | `AscendConfig.runtime_config` 存放解析后的 `RuntimeConfig` 实例 | 可选检测器、转储与热轮询默认关闭（无热路径检测开销），但启动时仍会执行日志与指标级别初始化 |
| 在线修改前提 | 须同时设 `runtime_config_hot_reload: true` | 默认 `false` 下仅启动时合并一次，运行期改磁盘 JSON 不会生效 |

## 关联路径键与六大配置分区

`build_runtime_config_from_additional` 分别读取文件路径和配置内容。文件放在哪里由配套参数 `runtime_config_path` 决定。以下表格先列出两组路径设置，再列出 `runtime_config` 内的六个 JSON 分区。

| 附加配置键 / JSON 分区 | 类型与默认值 | 职责与关键约束 |
| --- | --- | --- |
| `runtime_config_path` | `str \| None = None` | 指定 `runtime_config.json` 路径（须为字符串，越出当前工作目录时打印安全提示日志）；省略时取 `<cwd>/runtime/config/runtime_config.json` |
| `runtime_report_dir` / `runtime_dump_dir` | `str \| None = None` | 可选覆盖事故报告目录（默认 `<runtime_root>/report`）与初始 `dump.dump_dir` 种子路径 |
| `runtime_config.detector` | `dict`（各检测器默认关闭） | 注册在 `detector_catalog` 中的在线数值/健康检测器开关、采样窗口与阈值 |
| `runtime_config.dump` | `dict`（默认关闭） | 控制自动异常转储配额/冷却及手动水位线 `manual_dump`（配合热重载按整数递增 `1 -> 2 -> 3` 单次抓取） |
| `runtime_config.actions` / `report` | `dict` | 控制检测到异常后的响应动作与结构化事故报告落盘开关 |
| `runtime_config.ascend_log` / `metrics` | `dict` | 动态调整模块日志级别（如 `vllm` logger）及 `ms_service_metric` 指标粒度（`"basic"` / `"detail"` 或 `0` / `1`） |

## 代价与互斥边界

- **启动覆写（Startup Overwrite）先后顺序**：Worker 启动持久化时，会用「内置默认值 + `additional_config.runtime_config`」整份覆写磁盘上的 `runtime_config.json`。要做手动一次性水位线抓取（`dump.manual_dump`），应先配 `runtime_config_hot_reload: true` 拉起服务；等服务就绪后再编辑运行中的 `runtime_config.json` 将 `manual_dump` 逐次加 1，不要在启动前把整数预先写进旧文件。
- **内存 HTTP 端点会被后续文件重载覆盖**：通过在线管理端点修改 `metrics.level` 仅更新进程内存，不会回写 `runtime_config.json`。一旦后续编辑了 `runtime_config.json` 的任意字段触发整文件重载，`metrics.level` 就会被文件里的旧值覆盖，因此同一实例只应固定选用一种调整通道。
- **热重载开关与静态环境变量不在该字典内**：`runtime_config_hot_reload` 属于仅启动期顶层键，写进 `runtime_config` 子字典会被 `validate_runtime_config` 拒绝并回退默认配置。对于 `TASK_QUEUE_ENABLE`、集合通信（HCCL）缓冲和绑核等进程级静态环境变量，仍须在启动前配置（静态调优变量与运行时观测的分工见[昇腾运行时与调优](../concepts/ascend-runtime-and-tuning.md)）。

## 对照源码

- `AscendConfig` 分开声明路径、热重载与配置对象 [C1][C2]。工厂先解析输入，再过滤原始键并注入实例 [C3][C4][C5]。
- `RuntimeConfig` 将覆盖层合并到默认值，Worker 主进程负责持久化 [C6][C9][C10]。JSON 分区、启动覆写和手动转储操作见 [S7][S8]。
- **待核**：本工作区未挂载 NPU 实机，尚无开启各在线检测器与连续 dump 时的单步延迟增量实测 [!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["runtime_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `Any` |
| 默认表达式 | `None` |
| 定义 | `vllm_ascend/ascend_config.py:711` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

Runtime object constructed in init_ascend_config (not from additional_config dict).

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.runtime_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
