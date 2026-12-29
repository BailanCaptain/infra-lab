---
id: finegrained-tp-config-05b83fcdcf7d
title: finegrained_tp_config
type: param
origin: seed
evidence: C
summary: >-
  finegrained_tp_config 让 MoE 模型按模块借用数据并行组切分权重。七个子键默认都为 1，只有大于 1 才切分。是否需要图模式取决于模块和模型。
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
verified: [releases/v0.34.0]
updated: '2026-12-29'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 七个子键分工与前置条件
  开了的代价: 生产边界与防坑速查表
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L744'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1455-L1503'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1505-L1560'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1561-L1617'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1618-L1642'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L902-L907'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1486-L1497'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1044-L1062'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L113-L131'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L246-L250'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L200-L219'
rawSources:
  - >-
    raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 用途与配置入口

在[预填充与解码分离](../concepts/pd-disaggregation.md)的解码节点上，全局[张量并行（TP）](../concepts/tensor-parallel.md)设为 1 时，每张[数据并行（DP）](../concepts/data-parallel.md)卡可能都保存一份完整的稠密层权重。用[细粒度 TP](../concepts/fine-grained-tp.md) 可以只切分占用较大的模块。例如 16 张 DP 卡把一个模块切成 8 份，就能组成两组，每组 8 张卡协作计算。

## 事实表

| 检查项 | 生效条件 |
| --- | --- |
| 配置入口 | `additional_config["finegrained_tp_config"]`。子键为非负整数，`0` 和 `1` 都不切分 |
| 共同约束 | 启用的每个尺寸都须整除 `data_parallel_size`，且模型须为 MoE |
| 必须用图的模块 | 注意力输出、稠密 MLP、共享专家、Kimi 输出门控与 Kimi KDA 输入投影。要求 `TP=PCP=1`、图模式和 PD 解码节点（`kv_consumer`） |
| 图模式调度 | 同时设置 `scheduler_config.recompute_scheduler_enable=true` 并接入 `PreemptOffloadConnector` |
| 捕获容量 | 覆盖 `min(max_num_batched_tokens, max_num_seqs × (1 + num_speculative_tokens))`。没有投机解码时投机词元数取 0 |

## 七个子键分工与前置条件

| 子键 | 默认值 | 切分对象与额外条件 |
| --- | --- | --- |
| `oproj_tensor_parallel_size` | 1 | 注意力输出投影 `o_proj`，需要图模式 |
| `mlp_tensor_parallel_size` | 1 | 稠密前馈层，需要图模式 |
| `lmhead_tensor_parallel_size` | 1 | 输出词表投影，不能同时启用批次分片采样或同模块 PCP 词表切分 |
| `embedding_tensor_parallel_size` | 1 | 输入词嵌入，不能同时启用同模块 PCP 词表切分 |
| `shared_expert_tensor_parallel_size` | 1 | 共享专家。要求 `TP=PCP=DCP=PP=1` 和图模式，不能开启 `enable_shared_expert_dp` 或 LoRA |
| `qkv_iproj_tensor_parallel_size` | 1 | QKV 输入投影。要求 `TP=PCP=PP=1` 和 PD 解码节点。GLM-5.3-Flash 需整除 `linear_num_heads`，允许 eager。Kimi K3.1 的 KDA 路径还要求 `DCP=1` 和图模式 |
| `gproj_tensor_parallel_size` | 1 | Kimi 输出门控投影，仅接受 `model_type="kimi_k31"`，要求 `TP=PCP=DCP=PP=1` 和图模式 |

这里 PCP 和 DCP 分别是预填充与解码上下文并行度，PP 是流水线并行度。只切分词表两端时，不会单独触发图模式、重算调度或抢占卸载检查。GLM 输入投影会显式补齐行数，不能把 Kimi KDA 的图模式要求套到它上面。

以下示例在 DP 为 16 的解码节点切分四个模块。组合连接器同时负责接收 KV 和抢占时卸载，实际地址与容量需按部署设置。

```bash
vllm serve /models/DeepSeek-R1 \
  --tensor-parallel-size 1 \
  --data-parallel-size 16 \
  --enable-expert-parallel \
  --additional-config '{"scheduler_config":{"recompute_scheduler_enable":true},"finegrained_tp_config":{"oproj_tensor_parallel_size":8,"mlp_tensor_parallel_size":8,"lmhead_tensor_parallel_size":8,"embedding_tensor_parallel_size":8}}' \
  --kv-transfer-config '{"kv_connector":"MultiConnector","kv_role":"kv_consumer","kv_connector_extra_config":{"connectors":[{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer","kv_port":"28000","kv_connector_extra_config":{"prefill":{"dp_size":1,"tp_size":1},"decode":{"dp_size":16,"tp_size":1}}},{"kv_connector":"PreemptOffloadConnector","kv_role":"kv_consumer","kv_connector_extra_config":{"cpu_bytes_to_use_per_rank":17179869184}}]}}'
```

## 生产边界与防坑速查表

图调度负责对齐跨 DP 通信的词元数。若某一步超出图捕获容量而回落到逐算子执行，各卡的通信长度可能不一致。检查时先看 `max_cudagraph_capture_size`，未设置时取显式捕获列表的最大值。

| 现象 | 原因与处理 |
| --- | --- |
| 输出投影或 MLP 切分退回 1 | 未启用共享专家或 Kimi 图投影时，容量不足或缺失会告警并把这两个值都改为 1。提高捕获上限后重试 |
| 相同容量却直接报错 | 共享专家、Kimi KDA 输入或输出门控投影启用时，容量不足触发 `ValueError` |
| 开启共享专家切分后报错 | 对 `qwen3_moe`，若 `shared_expert_intermediate_size` 缺失或不大于 0，校验器拒绝切分。还要排除共享权重复制和 LoRA |
| 共享专家没有并入 MegaMoE | 已建立共享专家细粒度 TP 组时，直接保留单独前向。即使 [enable_fused_mc2](enable-fused-mc2-782bf6f2bf48.md) 设为 3，也会跳过共享专家融合 |
| 抢占或调度检查失败 | 检查重算开关和组合连接器。抢占后若回到预填充端重算，可能损失 KV 精度 |
| 词表切分报错 | 检查[PCP 词表分片](enable-pcp-embedding-lmhead-weight-sharding-91c5a17a08c9.md)与批次分片采样，两项互斥独立生效 |

## 对照源码

- 默认工厂 [C1]，`FinegrainedTPConfig` 七个整数、非负校验与 `requires_graph` [C2]。投影及共享专家检查 [C3] 与 `model_uses_kimi_kda` [C10] 共同决定模型限制。
- 捕获上限与两类处理见 [C4]，MoE 和 DP 整除检查见 [C5]。重算调度 [C6] 与连接器 [C7] 分别校验。
- 采样互斥 [C8] 和词表分片互斥 [C9] 在不同位置执行。共享专家融合旁路见 [C11]。分组示例为静态推导 [D]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["finegrained_tp_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `FinegrainedTPConfig` |
| 默认表达式 | `dataclasses.field(default_factory=lambda: FinegrainedTPConfig())` |
| 定义 | `vllm_ascend/ascend_config.py:744` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if vc.parallel_config.enable_batch_sharded_sampling:
    if self.finegrained_tp_config.lmhead_tensor_parallel_size > 1:
        raise ValueError('enable_batch_sharded_sampling is incompatible with finegrained_tp_config.lmhead_tensor_parallel_size. Please disable one of them.')
    if self.enable_pcp_embedding_lmhead_weight_sharding and vc.parallel_config.prefill_context_parallel_size > 1:
        raise ValueError('batch-sharded sampling is incompatible with enable_pcp_embedding_lmhead_weight_sharding when PCP is enabled. Please disable one of them.')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.finegrained_tp_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
