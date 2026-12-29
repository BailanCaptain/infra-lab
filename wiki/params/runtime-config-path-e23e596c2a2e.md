---
id: runtime-config-path-e23e596c2a2e
title: runtime_config_path
type: param
origin: direct
evidence: C
summary: >-
  runtime_config_path 指定运行期配置文件的落盘位置，启动时会用本次配置覆盖该路径下的旧内容。
aliases:
  - runtime_config_path
  - additional_config.runtime_config_path
  - RuntimeConfig 路径
relations:
  - to: runtime-config-abb228bbf148
    kind: builds-on
    note: 启动覆盖层决定 JSON 的初始内容
  - to: runtime-config-hot-reload-9c9ab794933a
    kind: builds-on
    note: 热重载决定服务是否跟踪文件变化
  - to: ascend-config-system
    kind: builds-on
    note: 启动工厂解析路径并注入配置对象
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L708'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/__init__.py#L70-L105'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/config.py#L442-L487'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/config.py#L507-L516'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/config.py#L612-L627'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/config.py#L705-L744'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/dist.py#L189-L210'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2053-L2065'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2111-L2133'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/observability/runtime_config/__init__.py#L34-L58'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L124-L133'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/runtime_config.md#L1-L9'
---
## 改了 JSON，为什么重启后又变回去？

假设两个服务从同一目录启动，都想给自己的 Runtime Guard 调日志。若沿用默认文件名，第二个服务启动时可能覆盖第一个服务的配置。给每个实例分配独立文件，把希望重启后保留的值写进 [runtime_config](runtime-config-abb228bbf148.md)。

以下是配置格式示例，未在 NPU 上运行。示例为实例 A 指定文件，同时打开[热重载](runtime-config-hot-reload-9c9ab794933a.md)。

```bash
vllm serve Qwen/Qwen3-8B \
  --additional-config '{
    "runtime_config_path":"/data/instance-a/config/runtime_config.json",
    "runtime_config":{"metrics":{"level":"basic"}},
    "runtime_config_hot_reload":true
  }'
```

## 事实表

| 项 | 取值与边界 |
| --- | --- |
| 入口 | `--additional-config` 的顶层键，与配置内容和热重载开关并列 |
| 类型 | `str \| None`，默认 `None`。非空值应指向具体文件，数字、列表等非字符串会触发 `ValueError` |
| 省略、`null` 或空字符串 | 解析到 `<cwd>/runtime/config/runtime_config.json`，其中 `cwd` 是进程的工作目录 |
| 在线编辑 | 默认关闭热重载，单独指定路径只改变读写位置 |

## 文件路径还会影响报告目录吗？

路径解析先展开用户目录，再解析成绝对路径。包含空字符（NUL）的路径会被拒绝。目标在工作目录之外时记录警告并继续，写入仍受文件系统权限约束。未显式设置 `runtime_report_dir` 时，报告目录取决于文件的直接父目录是否叫 `config`。

| 配置文件 | 默认报告目录 |
| --- | --- |
| `/data/instance-a/config/runtime_config.json` | `/data/instance-a/report` |
| `/data/instance-a/observability/live.json` | `/data/instance-a/observability/report` |

## 按写入顺序定位问题

1. 启动工厂先在内存中合并默认值和覆盖层。`AscendConfig.runtime_config_path` 保留传入值，`RuntimeConfig.config_path` 才是解析后的文件位置。查实际路径时看后者。
2. Worker 绑定时由负责写入的主进程创建父目录，写临时文件后替换目标文件。已有 JSON 会被覆盖。多副本可能各有写入者，不能假定整个集群只有一个写进程。
3. 先找 `worker leader persisted` 再做在线修改。若看到 `persist_bootstrap_config failed`，先核对挂载目录和写权限。即使内存配置已经生效，也不能据此判定磁盘写入成功。

## 对照源码

- 原始输入校验和热重载解析见 [C2][C10]，工厂剥离及注入见 [C8][C9]。
- 默认路径、越界告警与报告目录推导见 [C3][C4]。临时文件替换、覆盖及写入者选举见 [C5][C6][C7]。
- 启动参数分工见 [S11]，同名文件的覆盖风险与重启后保留设置的办法见 [S12]。两个目录示例按父目录名称推导 [D]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["runtime_config_path"]` |
| 所属类 | `AscendConfig` |
| 类型 | `str \| None` |
| 默认表达式 | `None` |
| 定义 | `vllm_ascend/ascend_config.py:708` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.runtime_config_path` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
