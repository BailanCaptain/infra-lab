---
id: runtime-config-abb228bbf148
title: runtime_config
type: param
origin: seed
evidence: C
summary: >-
  v0.32.0rc 起新增的 Runtime Guard 在线控制面启动覆盖字典（additional_config.runtime_config），在进程启动时叠加到默认配置并覆写
  runtime_config.json，统一管理异常检测器、水位线 dump、动态日志级别、指标粒度与事故报告；配套路径键 runtime_config_path 一并折入本页。
aliases:
  - RuntimeConfig
  - Runtime Guard 配置
  - additional_config.runtime_config
  - runtime_config_path
  - additional_config.runtime_config_path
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
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 关联路径键与六大配置分区
  开了的代价: 代价与互斥边界
sources:
  - >-
    vllm-ascend@9228f19e678b3a1a8e6a399641f87fd638901419:vllm_ascend/ascend_config.py#L711
  - 'vllm-ascend@9228f19e:vllm_ascend/ascend_config.py#L708-L711'
  - 'vllm-ascend@9228f19e:vllm_ascend/ascend_config.py#L2053-L2062'
  - 'vllm-ascend@9228f19e:vllm_ascend/ascend_config.py#L2129-L2132'
  - 'vllm-ascend@9228f19e:vllm_ascend/observability/runtime_config/__init__.py#L65-L115'
  - 'vllm-ascend@9228f19e:vllm_ascend/observability/runtime_config/config.py#L510-L695'
  - >-
    vllm-ascend@9228f19e:docs/source/user_guide/configuration/runtime_config.md#L1-L46
  - >-
    vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/runtime_guard.md#L11-L58
rawSources:
  - >-
    raw/sha256-a32318f528e820e35d2696b603125b541a63a9489e72352ceb5367f8b56b2f06.md
---
## 用途与配置入口

启动服务时，`runtime_config` 会把传入的子字典覆盖到内置默认值上，并由每个推理引擎核心（`EngineCore`）的主工作进程（Leader Worker）写出运行期可读的 `runtime_config.json` 文件。线上偶发乱码、数值溢出（NaN）、长尾毛刺或需要临时打开 `DEBUG` 日志时，传统做法必须改参数重启整组 `vllm serve` 实例；自 `v0.32.0rc` 起引入的 **Runtime Guard** 在线控制面用这份落盘文件统一管理异常检测器、按波次水位线触发的张量转储（dump）、动态日志级别与服务指标粒度（`v0.30.0` 基线尚无此字段）。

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
| 配置入口 | `--additional-config '{"runtime_config": {...}}'` | 传入非字典（如列表、字符串或布尔值）在启动期直接抛 `ValueError` |
| 关联路径键 | `runtime_config_path: str \| None = None`（已折入本页） | 省略时默认落盘到 `<cwd>/runtime/config/runtime_config.json` |
| 启动覆写语义 | `内置默认 <- runtime_config 覆盖层`，并**覆写**已有 JSON 文件 | 启动前手工改过磁盘 JSON 但未写进 `runtime_config` 的内容会在拉起时被刷掉 |
| 运行时对象类型 | `AscendConfig.runtime_config` 存放解析后的 `RuntimeConfig` 实例 | 可选检测器、转储与热轮询默认关闭（无热路径检测开销），但启动时仍会执行日志与指标级别初始化 |
| 在线修改前提 | 须同时设 `runtime_config_hot_reload: true` | 默认 `false` 下仅启动时合并一次，运行期改磁盘 JSON 不会生效 |
| 版本可用性 | `v0.32.0rc` 起引入（`v0.34.0` 与 `main` 延续） | 标准 `v0.30.0`（未装 `vllm_omni`）传此键会在启动校验阶段因未知字段报错 |

## 关联路径键与六大配置分区

`build_runtime_config_from_additional` 会在构造 `AscendConfig` 前一并提取启动期路径种子与覆盖层字典，相关顶层附加键统一在本页说明：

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

- **顶层字段、启动剥离与引导落盘**：`main` 字段定义见 `ascend_config.py#L708-L711` [C1][C2]，`init_ascend_config` 剥离并注入 `RuntimeConfig` 实例见 `ascend_config.py#L2053-L2062, #L2129-L2132` [C3][C4]；`build_runtime_config_from_additional` 与 `RuntimeConfig._bootstrap` 持久化覆写逻辑见 `observability/runtime_config/__init__.py#L65-L115` 与 `config.py#L510-L695` [C5][C6]。
- **官方文档对照**：`runtime_config.md#L1-L46`（JSON 结构、启动覆写契约与水位线 dump 规程）[S7] 与 `runtime_guard.md#L11-L58`（检测器默认关闭、热路径门控及运维用法）[S8] 与源码实现一致 [D]。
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
| 版本 | main · 9228f19e678b3a1a8e6a399641f87fd638901419 |

字段注释：

Runtime object constructed in init_ascend_config (not from additional_config dict).

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.runtime_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `7f89bbb5` |
| main | 有 | `9228f19e` |
