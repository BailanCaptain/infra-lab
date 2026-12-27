---
id: enable-pcp-embedding-lmhead-weight-sharding-91c5a17a08c9
title: enable_pcp_embedding_lmhead_weight_sharding
type: param
summary: >-
  PCP>1 且模块匹配 embed_tokens/head 且未禁用 TP 时，按 TP×PCP 网格切分词表权重；默认 true，与同模块细粒度
  TP 互斥，v0.32.0rc 起另与 enable_batch_sharded_sampling 互斥。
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
updated: '2026-12-27'
verified:
  - releases/v0.30.0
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
  - >-
    vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L582
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1322-L1436'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/vocab_parallel_embedding.py#L92-L133'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/vocab_parallel_embedding.py#L301-L435'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/vocab_parallel_embedding.py#L560-L625'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L240-L246'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1694-L1700'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1652-L1658'
  - >-
    vllm-ascend@c09d3e20:docs/source/user_guide/configuration/additional_config.md#L66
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

开启预填充上下文并行 PCP（`prefill_context_parallel_size > 1`，把长提示词沿序列维度切给多张卡并行预填充，见 [Context Parallel](../concepts/context-parallel.md)）后，如果只按张量并行 TP（Tensor Parallel，把权重按通道或词表分给多卡）切分词表，PCP 组内每张卡仍会重复保存同一份词表切片。`enable_pcp_embedding_lmhead_weight_sharding`（`bool`，默认 **`True`**）把这份重复切片沿 PCP 维度再均分一刀，让每张卡少存 $(1 - 1/\text{PCP})$ 的词表行（多模态模型的图像特征走独立的[多模态编码器缓存](../concepts/multimodal-encoder-cache.md)，不经过这里的文本词表矩阵）。

只要模块未显式传 `disable_tp=True` 且前缀包含 `embed_tokens`（首层词嵌入查表，见 [embedding](../concepts/embedding.md)）或 `head`（末层词表投影，见 [LM Head](../concepts/lm-head.md)），补齐后的词表行数就会按 **TP × PCP 网格**（PCP 为内维）切成 $1 / (\text{TP} \times \text{PCP})$。之所以两侧新增通信次数不同，是因为输入查表需要先凑齐各卡负责的 token 编号、查完再把向量归约发回对应卡（多 2 次通信），而输出投影只需在算完本地词表分片分数后拼回完整词表维（常规路径多 1 次通信）。

常规 PCP 部署保持默认 `true` 即可。若要改用 `finegrained_tp_config` 下的[细粒度 TP](../concepts/fine-grained-tp.md)（仅限混合专家 MoE 模型，且模块 TP 大小须整除数据并行度 `data_parallel_size`），或在 `v0.32.0rc` 及以上版本同时开启批次切分采样 `enable_batch_sharded_sampling`，则必须把本键显式设为 `false` 以避开 `ValueError`。下面以 MoE 模型 `Qwen/Qwen3-30B-A3B` 演示关闭本键、让路 `finegrained_tp_config.lmhead_tensor_parallel_size` 的写法（若在 `Qwen/Qwen3-8B` 等稠密模型上仅需回退旧词表布局，只传 `'{"enable_pcp_embedding_lmhead_weight_sharding": false}'` 即可；本工作区无 NPU 实机执行验证）：

```bash
VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-30B-A3B \
  --data-parallel-size 4 \
  --tensor-parallel-size 1 \
  --prefill-context-parallel-size 2 \
  --enable-expert-parallel \
  --additional-config '{"finegrained_tp_config": {"lmhead_tensor_parallel_size": 2}, "enable_pcp_embedding_lmhead_weight_sharding": false}'
```

## 事实表

启用 `PCP > 1` 或组合细粒度 TP 时，先核对下表中的生效门与硬互斥条件：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["enable_pcp_embedding_lmhead_weight_sharding"]`（`bool = True`） | 默认开启；读取函数带缓存，不支持运行期热切换 |
| 生效门与优先级 | `disable_tp` 为真时优先保持复制；否则要求 `prefix` 含 `embed_tokens` 或 `head`、本键为真且 `PCP > 1` | `PCP = 1` 不触发；显式传 `disable_tp=True` 的特殊头（如 `markov_head`）不会被切开 |
| 细粒度 TP 与采样互斥 | 与 `finegrained_tp_config` 同模块切分同开抛 `ValueError`；`v0.32.0rc+` 另互斥 `enable_batch_sharded_sampling`（`PCP > 1` 时） | 细粒度 TP 的关闭默认值在 `v0.30.0` 为 `0`、`v0.32.0rc+` 改为 `1`（兼容 `0`），启用时还须满足 MoE 模型与整除 `DP` |
| 新增通信与缓冲约束 | `embed_tokens` 多 2 次 PCP 通信（All-Gather 凑齐输入 + Reduce-Scatter 归约发回），`lm_head` 常规路径多 1 次 PCP All-Gather | 词表侧受静态 token 交换缓冲上限约束，单步 token 超限会直接报错 |
| Runner 前提 | `v0.30.0` / `v0.32.0rc` 要求开启 [Model Runner V2](../concepts/model-runner-v2.md) 才允许 `PCP > 1` | `v0.34.0+` 已移除旧版 Runner，默认统一运行在 V2 架构下 |

## 网格切分示例与两侧新增通信

```wiki-diagram
file: param-pcp-embed-lmhead-sharding
```

用一个整数示意观察切分与通信：假设补齐后的词表共 8 行、隐藏维 `hidden = 2`、`TP = 2`、`PCP = 2`。只按 TP 切时每卡存 4 行（8 个数）；开启 PCP 分片后，四个逻辑分片分别保存词表行 `0–1`、`2–3`、`4–5`、`6–7`，每卡只存 2 行（4 个数）。查询 token 5 时，只有保存行 `4–5` 的分片给出有效向量、其余分片贡献 0，再通过后续归约把结果送回需要 token 5 的位置（此例只计权重元素，不含交换缓冲）。

**权重省下来，两侧都会多出 PCP 组内通信**（All-Gather 指每张卡把各自切片收集拼齐到全组；Reduce-Scatter 指先把各卡结果按位置求和，再按卡切分发回各自负责段；All-Reduce 指全组按位置求和并让每张卡拿到完整结果）：

| 模块侧 | 开启 PCP 词表分片后的通信顺序 | 相对仅 TP 切分的增量 |
| --- | --- | --- |
| **`embed_tokens` 侧** | ① PCP 组内 All-Gather（把各卡负责的子序列 token 编号收集拼齐到每张卡） → ② 本地查表（未命中本分片行置 0） → ③ PCP 组内 Reduce-Scatter（把各分片查出的向量相加归约，再按卡切分发回各自持有段） → ④ TP 组内 All-Reduce 累加各 TP 分片查出的嵌入向量（隐藏维 `[T, H]`；未命中分片已置 0） | **多 2 次 PCP 通信**（All-Gather + Reduce-Scatter） |
| **`lm_head` 侧** | ① 本地词表分片投影 → ② 常规路径先在 PCP 组 All-Gather（收集各 PCP 分片的词表分数） → ③ 再在 TP 组 All-Gather 拼回完整 logits（未归一化的词表打分） | 常规路径 **多 1 次 PCP All-Gather**；投机解码（speculative decoding）等传 `skip_gather` 的调用方两条路径均不 gather，不受影响 |

## 互斥规则、静态缓冲容量与部署边界

- **细粒度 TP 与采样互斥规则**：为同一模块配置 `finegrained_tp_config.embedding_tensor_parallel_size` 或 `finegrained_tp_config.lmhead_tensor_parallel_size` 时，必须把本键设为 `false`。注意 `v0.30.0` 中细粒度 TP 字段默认 `0` 表示关闭（`> 0` 即启用），而 `v0.32.0rc` 起默认改为 `1` 表示关闭（`> 1` 才启用，同时兼容旧配置写 `0`）；启用细粒度 TP 还要求模型为 MoE 且 `data_parallel_size` 能被该模块 TP 大小整除。此外，`v0.32.0rc` 起在 `PCP > 1` 时还将本键与批次切分采样 `enable_batch_sharded_sampling` 设为互斥，启用上述任一特性时均需显式传 `false`（关闭本键不跳过其他配置校验）。
- **静态 token 交换缓冲容量限制**：`embed_tokens` 侧的 PCP token 交换使用预分配的静态缓冲区。即使权重显存充足，只要单步输入 token 数超出该缓冲上限，运行期仍会直接报错并提示核对图捕获上限与单步批 token 预算。
- **拓扑边界**：当 `PCP = 1` 时本键不进入 `TP × PCP` 分片路径，词表仍保持纯 TP 切分。历史双机算例中的 `PCP = 1` 约束与词表切片口径，统一汇总在[固定双机的参数边界](../concepts/glm-5-3-flash-two-node.md#固定双机的参数边界)。

## 对照源码

- **配置定义、细粒度 TP 校验与缓存清理**：`v0.30.0` 基线字段定义见 `ascend_config.py#L582` [C1]，细粒度 TP 约束见 `ascend_config.py#L1322-L1436` [C2]，读取与缓存清理见 `utils.py#L240-L246, #L1694-L1700` [C6][C7]，`PCP > 1` 要求 V2 runner 见 `platform.py#L1652-L1658` [C8]，官方配置表说明见 `additional_config.md#L66` [S9]。
- **生效门、切分通信与静态缓冲校验**：`vocab_parallel_embedding.py#L92-L133` 负责 `disable_tp` 优先级、前缀匹配与细粒度 TP 冲突检查 [C3]；`#L301-L435` 与 `#L560-L625` 分别实现 `embed_tokens` 的静态缓冲容量检查、PCP All-Gather/Reduce-Scatter 与 TP All-Reduce 顺序及 `lm_head` 两级 All-Gather（含 `skip_gather` 例外）[C4][C5]。
- **待核**：`1/PCP` 为同格式同补齐条件下的权重分片比例，实际整卡显存（含交换缓冲）、时延与精度对照在本工作区尚无 NPU 实机验证 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["enable_pcp_embedding_lmhead_weight_sharding"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `True` |
| 定义 | `vllm_ascend/ascend_config.py:582` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_pcp_embedding_lmhead_weight_sharding` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
