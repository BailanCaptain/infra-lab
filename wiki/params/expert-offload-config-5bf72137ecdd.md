---
id: expert-offload-config-5bf72137ecdd
title: expert_offload_config
type: param
origin: seed
evidence: C
summary: >-
  v0.34.0 起新增的单卡 MoE 专家权重卸载配置（ExpertOffloadConfig），折入
  enabled、num_device_experts、protected_positions 与 suffix_experts 四个子键，支持 Ascend 950（A5）单卡无损精确专家卸载与可选的有损 DSpark 专家池路由。
aliases:
  - ExpertOffloadConfig
  - additional_config.expert_offload_config
  - expert_offload_config.enabled
  - expert_offload_config.num_device_experts
  - expert_offload_config.protected_positions
  - expert_offload_config.suffix_experts
  - 单卡专家卸载配置
  - MoE 专家卸载
relations:
  - to: moe
    kind: builds-on
    note: 稀疏路由专家的权重结构与 Top-K 激活原理在那一页讲，本页聚焦单卡主机内存卸载与常驻槽位配置
  - to: dspark
    kind: builds-on
    note: 开启 protected_positions 与 suffix_experts 后的有损专家池路由仅面向检查点原生 DSpark 投机验证
  - to: ascend-950-architecture
    kind: builds-on
    note: 当前实现仅放行 Ascend 950（A5 / FP8_OPTIMIZED）硬件族，A2 与 A3 启动期直接拦截
  - to: ascend-config-system
    kind: builds-on
    note: 对应只读冻结子配置类 ExpertOffloadConfig，由 validate_expert_offload_config 在初始化阶段执行全量组合校验
verified:
  - releases/v0.30.0
updated: '2026-12-06'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 四个子键与两档工作模式
  开了的代价: 生产边界与防坑速查表
sources:
  - >-
    vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/ascend_config.py#L767
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L508-L525'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L823-L828'
  - 'vllm-ascend@d9945916:vllm_ascend/distributed/expert_transfer/expert_offload_config.py#L14-L142'
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/configuration/additional_config.md#L78-L120
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

`expert_offload_config` 用于**在单张 Ascend 950（A5）卡上运行总权重超出单卡显存的稀疏 [MoE（混合专家）](../concepts/moe.md)模型**：它只在 NPU 显存中保留固定数量（`num_device_experts`）的常驻专家槽位，把其余路由专家权重留在主机内存（CPU DRAM），前向计算时按需把本次选中的专家搬进设备槽位执行。

它是自 `v0.34.0` 起新增的 `--additional-config` 顶层只读子配置（对应 `ExpertOffloadConfig`，默认 `enabled=false`；`v0.30.0` 与 `v0.32.0rc` 尚无此字段）。不配置后两个路由字段时，它提供**无损精确卸载**（计算结果与全专家驻留一致）；同时配置 `protected_positions` 与 `suffix_experts` 时，会进一步启用面向 [DSpark](../concepts/dspark.md) 投机验证的**有损专家池路由**以收紧每步需搬运的专家集合。

```bash
# 模式一：单卡无损精确 MoE 专家卸载（Ascend 950，须配合 --enforce-eager 或 mode=0 + FULL_DECODE_ONLY）
vllm serve /models/DeepSeek-V4.1-Flash \
  --tensor-parallel-size 1 \
  --compilation-config '{"mode":0,"cudagraph_mode":"FULL_DECODE_ONLY"}' \
  --additional-config '{"expert_offload_config":{"enabled":true,"num_device_experts":84}}'

# 模式二：叠加有损 DSpark 专家池路由（P2E2 即 protected_positions=2, suffix_experts=2，单条 4 位投机请求去重前候选池至多 2K+4 个专家，同批其余解码请求另行并入；需开启检查点原生 DSpark 且草稿 eager、固定验证）
vllm serve /models/DeepSeek-V4.1-Flash \
  --tensor-parallel-size 1 \
  --compilation-config '{"mode":0,"cudagraph_mode":"FULL_DECODE_ONLY"}' \
  --speculative-config '{"method":"dspark","model":"/models/DeepSeek-V4.1-Flash","num_speculative_tokens":3,"enforce_eager":true}' \
  --additional-config '{"expert_offload_config":{"enabled":true,"num_device_experts":84,"protected_positions":2,"suffix_experts":2}}'
```

上面两条命令中，两条都显式指定了 `--compilation-config '{"mode":0,"cudagraph_mode":"FULL_DECODE_ONLY"}'`（否则默认的 `VLLM_COMPILE` 与 `FULL_AND_PIECEWISE` 会在启动期直接被拒绝，也可改用 `--enforce-eager`）。模式一仅启用精确卸载，输出与常规路由等价；模式二叠加检查点原生 DSpark 投机解码（`enforce_eager=true` 且关闭自适应验证）与有损候选池限制，仅应在接受精度与生成文本可能变化、并完成评测核对后使用。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"expert_offload_config": {...}}'` | 默认 `enabled=false`，配置对象声明 `frozen=True`（初始化后只读不可改） |
| 硬件要求 | 仅限 Ascend 950（`DeviceAdaptorFamily.FP8_OPTIMIZED`） | 在 Atlas A2 / A3 / 310P 上开启，启动期直接抛 `ValueError` |
| 并行形态 | 必须 `TP=DP=PP=PCP=DCP=1`，且关闭 EP / EPLB / **DBO（Dual-Batch Overlap，双批重叠）** | 专家槽位归属单 Worker 本地管理，不支持任何多卡分布式并行或 PD 分离 |
| 图模式限制 | `--enforce-eager`，或 `compilation_config.mode=NONE` 且 `cudagraph_mode ∈ {NONE, FULL_DECODE_ONLY}` | 禁用编译图、`PIECEWISE` 及混合图模式；支持均匀验证批次的 `FULL_DECODE_ONLY` 回放 |
| 槽位容量约束 | 开启时必填 `num_device_experts > 0`，且逐层满足 `top_k <= num_device_experts < num_experts` | 槽位数小于单 token 路由 `top_k` 或不小于总专家数时，建层校验直接抛 `ValueError` |
| 投机解码白名单 | 仅允许检查点原生 DeepSeek V4 DSpark 或 GLM-5.3-Flash MTP，且须 `enforce_eager=true`、关闭自适应验证 | 不支持外挂草稿权重路径、图模式草稿或开启 `enable_adaptive_verification` |
| 版本可用性 | `v0.34.0` 起引入（`main` 延续） | 标准 `v0.30.0` 与 `v0.32.0rc` 传此键会在配置解析阶段触发 `extra="forbid"` 报错 |

## 四个子键与两档工作模式

`ExpertOffloadConfig` 共有四个子键，折入本页统一说明：

| 子键路径 | 类型 | 默认值 | 校验与运行时语义 |
| --- | --- | --- | --- |
| `expert_offload_config.enabled` | `bool` | `False` | 是否启用单卡 MoE 专家卸载 |
| `expert_offload_config.num_device_experts` | `int \| None` | `None` | 开启卸载时必填且须 `> 0`；每层常驻在 NPU 显存中的专家槽位数，逐层校验 `top_k <= num_device_experts < num_experts` |
| `expert_offload_config.protected_positions` | `int \| None` | `None` | 投机验证序列前部受保护位置数（包含**锚点 token**，即投机验证起点的已接受词元），合法区间 `[1, num_speculative_tokens + 1]`；必须与 `suffix_experts` 成对设置 |
| `expert_offload_config.suffix_experts` | `int \| None` | `None` | 非保护验证位各自向共享专家池贡献的候选专家数，合法区间 `[0, TOP_K]`；每行最终仍从共享池中选出 `TopK` 个专家 |

两档工作模式的实际执行分流如下：

1. **无损精确卸载（仅设 `enabled=true` 与 `num_device_experts`）**：路由器按模型原生方式选出专家，单卡运行时把命中的常驻槽位直接送算，未命中的专家从主机内存按需载入槽位。包含预填充（Prefill）的批次本身需要加载全部专家，直接走原生路由。
2. **有损 DSpark 专家池路由（额外成对设置 `protected_positions` 与 `suffix_experts`）**：在纯解码验证批次中，前 `protected_positions` 个位置（含锚点）各自贡献完整的 `TopK` 专家，其后每个验证位仅贡献 `suffix_experts` 个候选专家，所有位置再共同在收缩后的共享池中挑选 `TopK` 专家，从而大幅减少单步跨总线换入专家数。填充（padding）行不贡献候选；无预填充批次中的常规单 token 解码请求也会贡献其 `TopK` 专家并参与共享池计算；含预填充批次、草稿前向、显存摸底（profiling）与不兼容路由器自动回退原生路由。

## 生产边界与防坑速查表

| 危害等级 | 触发条件 | 实际后果 | 应对方式 |
| --- | --- | --- | --- |
| 精度变化（静默有损） | 同时设置 `protected_positions` 与 `suffix_experts` | 收缩非保护验证位的候选专家池属于**有损优化**，会改变生成文本与模型精度 | 若需与原生推理完全等价，只设 `enabled` 与 `num_device_experts`，不要设置后两项；启用后须重新跑评测基准 |
| 启动期硬拦截 | 只填 `protected_positions` 或只填 `suffix_experts`，或 `enabled=false` 时填入两者 | `validate_expert_offload_config` 直接抛 `ValueError` | 两项必须同时留空或同时设置，且仅在 `enabled=true` 并配 DSpark 投机解码（`num_speculative_tokens > 0`）时有效 |
| 启动期硬拦截 | 硬件非 Ascend 950，或 `TP/DP/PP/PCP/DCP != 1`，或开启 EP / EPLB / DBO / LoRA / PD 分离（`kv_transfer_config`）/ 休眠模式（`enable_sleep_mode`） | 启动校验逐项抛 `ValueError` | 仅在 Ascend 950 单卡独占实例上使用；不要叠加分布式并行、PD 分离、LoRA 或休眠模式 |
| 启动期硬拦截 | 叠加通用 CPU 权重卸载（`offload_config.uva.cpu_offload_gb` 或 `prefetch.offload_group_size`）、`mix_placement`（共享专家混排）、`enable_force_eplb`、`enable_fused_mc2`、`multistream_overlap_shared_expert` 或 `rl_config.enabled` | 与专家槽位/预备主机字节缓冲不兼容，启动期直接抛 `ValueError` | 关闭上述冲突特性，并确保 `--load-format` 为 `auto`、`safetensors` 或 `pt`（支持逐专家加载与完整性追踪） |
| 启动期硬拦截 | 非 eager 模式下配置了 `compilation_config.mode != NONE` 或 `cudagraph_mode` 不属于 `{NONE, FULL_DECODE_ONLY}` | 编译图/分段图与卸载槽位不兼容，直接抛 `ValueError` | 使用 `--enforce-eager`，或设置 `compilation_config.mode=NONE` + `cudagraph_mode=FULL_DECODE_ONLY` |

## 对照源码

- **配置类定义与字段校验**：`AscendConfig.expert_offload_config` 字段与只读 `ExpertOffloadConfig`（`enabled=True` 时校验 `num_device_experts` 必填）见 `ascend_config.py#L508-L525, #L767` [C1][C2]；在 `derive_and_validate` 入口首行调用 `validate_expert_offload_config` 见 `ascend_config.py#L823-L828` [C3]。
- **全量前置条件与逐层槽位校验**：`validate_expert_offload_layer`（`top_k <= num_device_experts < num_experts`）与 `validate_expert_offload_config`（硬件 `FP8_OPTIMIZED` 门禁、单卡并行门禁、图模式门禁、投机白名单、冲突开关清单与 `protected_positions` / `suffix_experts` 区间校验）见 `expert_offload_config.py#L14-L142` [C4]。
- **官方参数说明**：单卡卸载适用条件与 P2E2 专家池行为见 `additional_config.md#L78-L120` [S5]。
- **待核**：尚缺本工作区 Ascend 950 真机上不同 `num_device_experts` 与 P2E2 参数组合的实测吞吐与评测精度数据 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["expert_offload_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `ExpertOffloadConfig` |
| 默认表达式 | `dataclasses.field(default_factory=ExpertOffloadConfig)` |
| 定义 | `vllm_ascend/ascend_config.py:767` [C1] |
| 版本 | main · d99459164dddfb6115d7ec6b07fe476a77706a92 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.expert_offload_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| main | 有 | `d9945916` |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 无 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
