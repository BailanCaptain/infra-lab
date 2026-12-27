---
id: finegrained-tp-config-05b83fcdcf7d
title: finegrained_tp_config
type: param
origin: seed
evidence: C
summary: >-
  面向 MoE 模型 PD 解码节点的细粒度按模块张量并行配置（FinegrainedTPConfig），在全局 TP=1 时沿数据并行（DP）轴独立切分注意力投影、稠密 MLP、词表头与共享专家权重；v0.30.0 含 4 个基础子键（默认 0），v0.32.0rc 将默认规范为 1，v0.34.0 起扩展至 7 个子键。
aliases:
  - additional_config.finegrained_tp_config
  - finegrained_tp_config.oproj_tensor_parallel_size
  - finegrained_tp_config.lmhead_tensor_parallel_size
  - finegrained_tp_config.embedding_tensor_parallel_size
  - finegrained_tp_config.mlp_tensor_parallel_size
  - finegrained_tp_config.shared_expert_tensor_parallel_size
  - finegrained_tp_config.qkv_iproj_tensor_parallel_size
  - finegrained_tp_config.gproj_tensor_parallel_size
  - 细粒度张量并行配置
relations:
  - to: fine-grained-tp
    kind: builds-on
    note: 细粒度张量并行的原理、模块通信切分与收益推导在那一页讲，本页聚焦参数子键、硬前提与跨版本约束
  - to: recompute-scheduler
    kind: builds-on
    note: 图模式细粒度 TP 强制开启 recompute_scheduler_enable=true 并配 PreemptOffloadConnector，确保解码节点步长保持纯 decode 形态
  - to: tensor-parallel
    kind: builds-on
    note: 常规全局张量并行切分原理在那一页讲，本页聚焦全局 TP=1 下按模块借用 DP 轴做局部切分的配置入口
  - to: data-parallel
    kind: builds-on
    note: 所有启用的细粒度 TP 尺寸都必须整除 data_parallel_size，通信组从 DP 维度划分
  - to: pd-disaggregation
    kind: builds-on
    note: 除词表与输出头外，其余五个图模式细粒度 TP 子键均强制要求运行在 PD 分离的解码（kv_consumer）节点上
  - to: acl-graph
    kind: builds-on
    note: 跨 DP 集合通信要求所有 Rank 每步 token 数一致，因此图模式子键依赖 ACLGraph 捕获上限覆盖最大解码步长
  - to: ascend-config-system
    kind: builds-on
    note: 对应 FinegrainedTPConfig 子配置类，由 _validate_preconditions 与 derive_and_validate 执行整除、图容量、重算调度与采样互斥校验
verified:
  - releases/v0.30.0
updated: '2026-12-27'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 七个子键分工与前置条件
  开了的代价: 生产边界与防坑速查表
sources:
  - >-
    vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L628
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L830-L839'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1322-L1435'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1145-L1160'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L920-L926'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L1481-L1669'
  - 'vllm-ascend@d9945916:vllm_ascend/platform.py#L1557-L1569'
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/feature_guide/Fine_grained_TP.md#L160-L200
rawSources:
  - >-
    raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 用途与配置入口

在 MoE 大模型大规模部署的解码节点（[PD 分离](../concepts/pd-disaggregation.md)中的 D 节点）上，通常会把全局[张量并行（TP）](../concepts/tensor-parallel.md)压成 `1`、把所有卡都投入[数据并行（DP）](../concepts/data-parallel.md)与专家并行（EP）以减少注意力冗余计算。但这会让非路由专家的大体积模块（如 `o_proj`、稠密 MLP、词表 `embedding` / `lm_head`、共享专家及 Kimi / GLM 投影层）在每张 DP 卡上完整复制，吃掉大量单卡显存。

`finegrained_tp_config` 允许在全局 `TP=1` 的前提下按模块沿 DP 轴做[细粒度张量并行](../concepts/fine-grained-tp.md)。在 `v0.30.0` 基线中它提供 4 个基础子键（`oproj`、`mlp`、`lmhead`、`embedding`，默认 `0`）；`v0.32.0rc` 将默认值规范为 `1`（保留 `0` 作为禁用别名）；`v0.34.0` 与 `main` 进一步新增 `shared_expert_tensor_parallel_size`、`qkv_iproj_tensor_parallel_size` 与 `gproj_tensor_parallel_size` 三个子键。

需要特别注意：**凡启用图模式细粒度 TP（`oproj`、`mlp`，以及 `v0.34.0+` 的 `shared_expert`、`gproj` 和 Kimi `qkv_iproj`），都强制同时开启[重算卸载调度](../concepts/recompute-scheduler.md)（`scheduler_config.recompute_scheduler_enable: true`）并在 `--kv-transfer-config` 中通过多连接器组合挂载 `PreemptOffloadConnector`**，确保被抢占的请求就地卸载到主机内存而不回退做本地预填充或退回 P 节点重算：

```bash
# v0.30.0 基线通用 PD 解码节点示例（开启 o_proj / mlp / lm_head / embedding 8 路切分）
vllm serve /models/DeepSeek-R1 \
  --tensor-parallel-size 1 \
  --data-parallel-size 16 \
  --enable-expert-parallel \
  --additional-config '{"scheduler_config":{"recompute_scheduler_enable":true},"finegrained_tp_config":{"oproj_tensor_parallel_size":8,"mlp_tensor_parallel_size":8,"lmhead_tensor_parallel_size":8,"embedding_tensor_parallel_size":8}}' \
  --kv-transfer-config '{"kv_connector":"MultiConnector","kv_role":"kv_consumer","kv_connector_extra_config":{"connectors":[{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer","kv_port":"28000","kv_connector_extra_config":{"prefill":{"dp_size":1,"tp_size":1},"decode":{"dp_size":16,"tp_size":1}}},{"kv_connector":"PreemptOffloadConnector","kv_role":"kv_consumer","kv_connector_extra_config":{"cpu_bytes_to_use_per_rank":17179869184}}]}}'
```

上面所有子键取值 `8` 均整除 `data_parallel_size=16`，并配齐了 `recompute_scheduler_enable=true` 与组合连接器中的 `PreemptOffloadConnector`；若仅启用 `lmhead_tensor_parallel_size` 或 `embedding_tensor_parallel_size`，则无需图模式、重算调度与 `PreemptOffloadConnector`。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"finegrained_tp_config": {...}}'` | `v0.30.0` 含 4 个非负整数键（默认 `0`，校验期按 `> 0` 触发——显式传 `1` 也会命中 `lmhead` 采样互斥等检查）；`v0.32.0rc` 默认改 `1` 并按 `> 1` 启用（兼容 `0`）；`v0.34.0+` 扩至 7 键 |
| 通用硬前提 | 必须为 MoE 模型（`model_config.is_moe`），且每个 `> 1` 的子键必须整除 `data_parallel_size` | 稠密模型或无法整除 `DP` 会在 `_validate_preconditions` 直接抛 `AssertionError` |
| 图模式 + PD 解码 | `oproj`、`mlp` 及 `v0.34.0+` 的 `shared_expert`、`gproj`、Kimi `qkv_iproj` 均要求开启图模式且为 PD 解码节点（`is_kv_consumer`） | 跨 DP 集合通信需要各 Rank 每步 token 数严格一致，仅图模式统一补齐步长能保证不死锁 |
| 重算调度 + 抢占卸载 | 所有图模式子键强制要求 `scheduler_config.recompute_scheduler_enable: true` **且** `--kv-transfer-config` 通过多连接器组合挂载 `PreemptOffloadConnector` | 缺任一项启动期直接抛 `AssertionError`：既要保持解码步形状，又要防止抢占请求退回 P 节点重算损失精度 |
| 捕获上限门禁 | 最大图捕获尺寸必须覆盖 `min(max_num_batched_tokens, max_num_seqs × (1 + num_speculative_tokens))` | 不满足时，`oproj`/`mlp` 会告警并静默重置为禁用值（`v0.30.0` 重置为 `0`，`v0.32.0rc+` 重置为 `1`）；`v0.34.0+` 新键直接抛 `ValueError` |
| 批量分片采样互斥 | `lmhead_tensor_parallel_size` 启用时与 `--enable-batch-sharded-sampling` 互斥（`v0.30.0` 按 `> 0` 判定，`v0.32.0rc+` 按 `> 1` 判定） | 同时开启在 `derive_and_validate` 直接抛 `ValueError` |
| 版本演进 | `v0.30.0` 4 键（默认 `0`）→ `v0.32.0rc` 默认改 `1` → `v0.34.0` / `main` 扩至 7 键 | `v0.30.0` / `v0.32.0rc` 传入三个新子键会在解析期报未知字段错误 |

## 七个子键分工与前置条件

`FinegrainedTPConfig` 的全部七个子键均折入本页统一管理：

| 子键路径 | 引入版本 | 默认值（`v0.30.0` / `v0.32.0rc+`） | 切分对象与专属约束 |
| --- | --- | --- | --- |
| `oproj_tensor_parallel_size` | `v0.30.0` | `0` / `1` | 注意力输出投影 `o_proj`；要求 `TP=1`、`PCP=1`、图模式、PD 解码节点、`recompute_scheduler_enable=true` 与 `PreemptOffloadConnector` |
| `mlp_tensor_parallel_size` | `v0.30.0` | `0` / `1` | 稠密 MLP 层；要求 `TP=1`、`PCP=1`、图模式、PD 解码节点、`recompute_scheduler_enable=true` 与 `PreemptOffloadConnector` |
| `lmhead_tensor_parallel_size` | `v0.30.0` | `0` / `1` | 输出词表投影 `lm_head`；与 `--enable-batch-sharded-sampling` 互斥，且不可与 PCP 词表分片叠加 |
| `embedding_tensor_parallel_size` | `v0.30.0` | `0` / `1` | 输入词表 `embedding`；与 PCP 词表分片不兼容 |
| `shared_expert_tensor_parallel_size` | `v0.34.0` | `—` / `1` | MoE 共享专家权重；要求 `TP=PCP=DCP=PP=1`、图模式、PD 解码节点、重算调度 + `PreemptOffloadConnector`、关闭 `enable_shared_expert_dp` 与 LoRA；若模型为不含共享专家的 `qwen3_moe`（如 `Qwen3-30B-A3B`，`shared_expert_intermediate_size=0`）启动期直接抛 `ValueError` |
| `qkv_iproj_tensor_parallel_size` | `v0.34.0` | `—` / `1` | QKV 输入投影；仅支持 GLM-5.3-Flash（须整除 `linear_num_heads`，允许 eager）与 Kimi-K3.1-Pro（须图模式、`TP=PCP=DCP=PP=1`、重算调度 + `PreemptOffloadConnector`），均要求 PD 解码节点 |
| `gproj_tensor_parallel_size` | `v0.34.0` | `—` / `1` | Kimi 全秩输出门控投影；仅支持 `model_type == "kimi_k31"`，要求 `TP=PCP=DCP=PP=1`、图模式、PD 解码节点、重算调度 + `PreemptOffloadConnector` |

图模式子键之所以同时锁定“图捕获上限 + 重算调度 + 抢占卸载”三件套，根因都在跨 DP 集合通信的步长一致性：跨 DP 卡切分权重后，所有参与 Rank 必须在每一步执行完全一致的图尺寸；一旦单步超出捕获上限回退到 Eager，或者解码节点混入本地预填充重算步，跨 DP 的 HCCL 集合通信就会因各卡 token 数不一致而死锁。

## 生产边界与防坑速查表

| 危害等级 | 触发条件 | 实际后果 | 应对方式 |
| --- | --- | --- | --- |
| 静默失效（高风险误配） | 仅启用 `oproj_tensor_parallel_size > 1` 或 `mlp_tensor_parallel_size > 1`，但 `max_cudagraph_capture_size` 小于最大解码步长 `max_step` | `_validate_preconditions` 不会报错退出，而是打印 warning 后**把两项静默重置为禁用值**（`v0.30.0` 重置为 `0`，`v0.32.0rc+` 重置为 `1`），导致单卡显存占用高于预期 | 调高 `max_cudagraph_capture_size`（或显式补齐 `cudagraph_capture_sizes`）覆盖 `min(max_num_batched_tokens, max_num_seqs × (1 + num_speculative_tokens))` |
| 启动期硬拦截 | 启用任一图模式细粒度 TP 子键，但漏配 `scheduler_config.recompute_scheduler_enable: true` 或 `--kv-transfer-config` 只配了裸 `MooncakeConnectorV1` 而未以多连接器组合挂载 `PreemptOffloadConnector` | 分别在 `derive_and_validate` 与平台校验期直接抛 `AssertionError` | 同时开启 `scheduler_config.recompute_scheduler_enable: true`，并用组合连接器同时挂载业务 KV 连接器与 `PreemptOffloadConnector` |
| 启动期硬拦截 | 启用 `v0.34.0+` 新键（`shared_expert` / `gproj` / Kimi `qkv_iproj`）时图捕获上限未覆盖 `max_step`，或开启 `--enforce-eager` / `CUDAGraphMode.NONE` | 直接抛 `ValueError` 或 `AssertionError` 拒绝启动 | 启用图捕获模式并确保最大捕获档位 `>= max_step` |
| 启动期硬拦截 | `shared_expert_tensor_parallel_size > 1` 用于无共享专家的 `qwen3_moe`（如 `Qwen3-30B-A3B`），或与 `enable_shared_expert_dp: true` / LoRA 同时开启 | 校验器明确抛 `ValueError` | 仅在含共享专家的 MoE 模型上启用，并关闭 `enable_shared_expert_dp` 与 `--enable-lora` |
| 启动期硬拦截 | 任一子键传入负数、未整除 `data_parallel_size`、用于稠密模型，或 `lmhead_tensor_parallel_size` 与 `--enable-batch-sharded-sampling` 并存 | 启动期直接抛 `ValueError` 或 `AssertionError` | 确认模型为 MoE、各子键为 `data_parallel_size` 正约数，并在 `lm_head` 切分与批量分片采样之间二选一 |

## 对照源码

- **v0.30.0 主基线定义、图容量回退与重算/卸载强制校验**：`AscendConfig.finegrained_tp_config`（`ascend_config.py#L628`）、`recompute_scheduler_enable` 强制检查（`ascend_config.py#L830-L839`）、4 键声明与 `max_step` 超限重置回 `0`（`ascend_config.py#L1322-L1435`）以及平台层 `PreemptOffloadConnector` 强制检查（`platform.py#L1145-L1160`）均已在主基线源码核实 [C1]。
- **v0.34.0 / main 七子键扩展与校验链**：`requires_graph`、`recompute_scheduler_enable` 校验（`ascend_config.py#L920-L926`）、7 键前置校验含新键超限抛 `ValueError` 与 `qwen3_moe` 共享专家检查（`ascend_config.py#L1481-L1669`）以及平台层 `PreemptOffloadConnector` 强制检查（`platform.py#L1557-L1569`）见同页来源索引 [C6]。
- **官方配置场景**：PD 解码节点完整组合连接器 + `PreemptOffloadConnector` + `recompute_scheduler_enable` 命令见 `Fine_grained_TP.md#L160-L200` [S8]。
- **待核**：尚缺本工作区真机对各细粒度 TP 组合在 TPOT 与显存占用上的独立复测数据 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["finegrained_tp_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `FinegrainedTPConfig` |
| 默认表达式 | `dataclasses.field(default_factory=lambda: FinegrainedTPConfig())` |
| 定义 | `vllm_ascend/ascend_config.py:628` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if vc.parallel_config.enable_batch_sharded_sampling:
    if self.finegrained_tp_config.lmhead_tensor_parallel_size > 0:
        raise ValueError('enable_batch_sharded_sampling is incompatible with finegrained_tp_config.lmhead_tensor_parallel_size. Please disable one of them.')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.finegrained_tp_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| main | 有 | `d9945916` |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
