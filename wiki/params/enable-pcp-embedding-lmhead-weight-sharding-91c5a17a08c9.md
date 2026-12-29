---
id: enable-pcp-embedding-lmhead-weight-sharding-91c5a17a08c9
title: enable_pcp_embedding_lmhead_weight_sharding
type: param
summary: >-
  预填充上下文并行时，默认沿 PCP 维度再切一次词表。每卡保存补齐词表的 1/(TP×PCP)，代价是输入查表多两次组内通信，常规输出投影多一次。
aliases:
  - enable_pcp_embedding_lmhead_weight_sharding
  - additional_config.enable_pcp_embedding_lmhead_weight_sharding
  - PCP embedding/LM-head 权重切分
  - TP×PCP 词表切分
legacyAnchors:
  一句话: 它怎么按 TP×PCP 切分词表，生效门是什么？
  为什么存在: 网格切分示例与两侧新增通信
  开了的代价: 互斥规则、静态缓冲容量与部署边界
  互斥规则静态缓冲容量与版本与-glm-边界: 互斥规则、静态缓冲容量与部署边界
origin: seed
evidence: C
updated: '2026-12-29'
verified: [releases/v0.34.0]
relations:
  - to: context-parallel
    kind: builds-on
    note: >-
      PCP 是那一页讲的预填充上下文并行；这个键管权重侧——PCP 组里词嵌入与输出词表投影还要不要每卡各存一份完整的 TP 切片
  - to: fine-grained-tp
    kind: conflicts-with
    note: >-
      和它的 embedding_tensor_parallel_size / lmhead_tensor_parallel_size
      切的是同一批权重，撞上在权重构建期直接抛 ValueError，二选一
  - to: ascend-config-system
    kind: builds-on
    note: 该顶层布尔键通过 AscendConfig 解析并带缓存读取，配置工厂刷新与未知键校验机制见该页
  - to: embedding
    kind: builds-on
    note: 开启后 embed_tokens 词表查表按 TP×PCP 网格分片并新增 PCP 组内 All-Gather 与 Reduce-Scatter
  - to: lm-head
    kind: builds-on
    note: 开启后 lm_head 词表投影按 TP×PCP 网格分片，常规路径在 TP 汇聚前多一次 PCP All-Gather
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L686'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1783-L1788'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L102-L143'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L230-L239'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L369-L420'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L565-L575'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L597-L623'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1044-L1062'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1466-L1473'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1622-L1642'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1052-L1053'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1086-L1087'
rawSources:
  - >-
    raw/sha256-1aa8655fe7ae8108619083e6d270af174771aee2760cba56fafd6c548c5514f8.md
  - >-
    raw/sha256-30bfc68d9d6c6cd14e897e08621272fd2703c84fe763ca84d30ff0df03a62926.md
  - >-
    raw/sha256-439f3d59c68ccbab5b7c12b7f491d8ac3c3e1a37dc972643dfd812e5f797f6a2.md
  - >-
    raw/sha256-5736c0dce478d0b48ce8ced966bd850c340874600180f3c4c62a49cae28e935c.md
  - >-
    raw/sha256-80f9325693f686699c926cb52fcbe2c1637294f0505b370c2046bc437e0a41ef.md
  - >-
    raw/sha256-921fbe7716cbd40fb8e821e8e7a64041b9406e2d298949703847854e5f605d34.md
  - >-
    raw/sha256-b4c233521b02d2783805e7bb877b5cc54f0a1ce018f865c48fe3005500157cba.md
  - >-
    raw/sha256-b6dee85cabd61a407e769b3afe87cad9ebab694e8557acb71a692aba730e6c8a.md
  - >-
    raw/sha256-bddcda0a13c3adcf3c60db59b54087b75b8e79a44f558dce1a8eef950c237ae8.md
  - >-
    raw/sha256-bfacc19702472408b9807eb9cbb7828d3e09d484fa40fe4128d3fa847cc446fa.md
  - >-
    raw/sha256-c464f43f6b53bd43e74846ad95a26448484a9ba179597922409ed7774ce99fff.md
  - >-
    raw/sha256-c72498576a170455c135d749651303ce5defbeb08b46a62e6c257bd2f15dcced.md
  - >-
    raw/sha256-c972368829e7e384b3c21d0815797ac0f5e2be6ddf069b67ecd9ccc8e557e677.md
  - >-
    raw/sha256-ca9a84111a41a3b9f040cdb3251cd2b13e2c00cf22725addb31dac226c9bc3b0.md
  - >-
    raw/sha256-d52e6721dafc61ddfe3628246bcae3cda0e6200d1a0263ff862b9e4889c9a67d.md
  - >-
    raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
  - >-
    raw/sha256-ebc514e0f60b58ff8115eb677ddc78fa222976b6c86c214942a1d9f8502a3fe7.md
---
## 它怎么按 TP×PCP 切分词表，生效门是什么？

[预填充上下文并行（PCP）](../concepts/context-parallel.md) 把长提示分给多张卡处理。只用张量并行（TP）切词表时，同一 TP 分片会在 PCP 组内重复存放。开启本键后，[输入嵌入](../concepts/embedding.md)和[输出词表投影](../concepts/lm-head.md)还能沿 PCP 维度分摊这份权重。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["enable_pcp_embedding_lmhead_weight_sharding"]`（`bool = True`） | 默认开启；读取函数带缓存，不支持运行期热切换 |
| 生效门与优先级 | `disable_tp` 为真时优先保持复制；否则要求 `prefix` 含 `embed_tokens` 或 `head`、本键为真且 `PCP > 1` | `PCP = 1` 不触发；显式传 `disable_tp=True` 的特殊头（如 `markov_head`）不会被切开 |
| 细粒度 TP | 同一模块只能选一种切分方案 | PCP 切分生效时，若该模块的细粒度 TP 大于 1，建层时抛 `ValueError` |
| 批次分片采样 | `PCP > 1` 且本键为真时与 `enable_batch_sharded_sampling` 互斥 | 配置阶段就会拒绝，不等到建层 |
| 新增通信与缓冲约束 | `embed_tokens` 多 2 次 PCP 通信（All-Gather 凑齐输入 + Reduce-Scatter 归约发回），`lm_head` 常规路径多 1 次 PCP All-Gather | 词表侧受静态 token 交换缓冲上限约束，单步 token 超限会直接报错 |

## 网格切分示例与两侧新增通信

```wiki-diagram
file: param-pcp-embed-lmhead-sharding
```

分片编号为 `TP rank × PCP 大小 + PCP rank`，固定 TP 编号时，PCP 编号连续变化。假设补齐后的词表共 8 行、隐藏维 `hidden = 2`、`TP = 2`、`PCP = 2`。只按 TP 切时每卡存 4 行（8 个数）；开启 PCP 分片后，四个逻辑分片分别保存词表行 `0–1`、`2–3`、`4–5`、`6–7`，每卡只存 2 行（4 个数）。查询 token 5 时，只有保存行 `4–5` 的分片给出有效向量、其余分片贡献 0，再通过后续归约把结果送回需要 token 5 的位置（此例只计权重元素，不含交换缓冲）。

省下权重显存的代价是额外通信。All-Gather 把各卡的切片拼齐。Reduce-Scatter 先逐位置求和，再把对应片段发回各卡。All-Reduce 则让每张卡都拿到完整的求和结果。

| 模块侧 | 开启 PCP 词表分片后的通信顺序 | 相对仅 TP 切分的增量 |
| --- | --- | --- |
| **`embed_tokens` 侧** | ① PCP 组内 All-Gather（把各卡负责的子序列 token 编号收集拼齐到每张卡） → ② 本地查表（未命中本分片行置 0） → ③ PCP 组内 Reduce-Scatter（把各分片查出的向量相加归约，再按卡切分发回各自持有段） → ④ TP 组内 All-Reduce 累加各 TP 分片查出的嵌入向量（隐藏维 `[T, H]`；未命中分片已置 0） | **多 2 次 PCP 通信**（All-Gather + Reduce-Scatter） |
| **`lm_head` 侧** | 本地投影后先在 PCP 组 All-Gather，再沿 TP 拼回完整词表打分，最后裁去补齐行 | 常规路径多一次 PCP All-Gather。`skip_gather=True` 时直接返回本地投影结果，跳过两次收集 |

## 互斥规则、静态缓冲容量与部署边界

**交换长度。** 静态容量取 `get_potential_max_tokens()` 与 `max_num_batched_tokens` 的较大值。交换长度必须覆盖本地行数且不能超过容量。举例说，多模态预处理时两卡分别有 98 和 130 行，若运行器公布的共同长度是 130，前一张卡就要先补 32 行。超限会报错，即使权重显存仍有余量。

**换用细粒度 TP。** 以下是关闭本键、改用两路输出头切分的配置示例。模型须为 MoE，切分数 2 能整除数据并行度 4。若还要开启批次分片采样，需同时关闭输出头的细粒度切分。

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --data-parallel-size 4 \
  --tensor-parallel-size 1 \
  --prefill-context-parallel-size 2 \
  --enable-expert-parallel \
  --additional-config '{"finegrained_tp_config": {"lmhead_tensor_parallel_size": 2}, "enable_pcp_embedding_lmhead_weight_sharding": false}'
```

`PCP=1` 时不会进入联合分片路径。若未选择其他切分方案，仍按 TP 切分，参见[固定双机的参数边界](../concepts/glm-5-3-flash-two-node.md#固定双机的参数边界)。上例仅示意配置，未在 NPU 上测速。

## 对照源码

- 字段 [C1] 和缓存读取 [C2]。`_resolve_vocab_parallel_plan` 先检查复制，再处理模块冲突与网格编号 [C3]。每卡行数按补齐后的分片数推导 [C4][D]。
- 输入交换长度、查表与归约见 [C5]，输出拼接顺序 [C6] 和 `skip_gather` 分支 [C7] 决定新增通信次数。
- 批次分片采样的两项校验 [C8] 与细粒度 TP 默认值 [C9]、模型和整除要求 [C10]、输出头及嵌入的启用阈值 [C11][C12] 分别检查。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["enable_pcp_embedding_lmhead_weight_sharding"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `True` |
| 定义 | `vllm_ascend/ascend_config.py:686` [C1] |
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

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_pcp_embedding_lmhead_weight_sharding` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
