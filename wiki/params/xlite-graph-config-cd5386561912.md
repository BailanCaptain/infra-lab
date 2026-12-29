---
id: xlite-graph-config-cd5386561912
title: xlite_graph_config
type: param
origin: direct
evidence: C
summary: >-
  xlite_graph_config 让支持的模型按批次词元数选择 Xlite 执行，超过预留容量就回到原生前向。
aliases:
  - XliteGraphConfig
  - additional_config.xlite_graph_config
  - Xlite 图模式配置
relations:
  - to: graph-mode-layer
    kind: builds-on
    note: 轻量运行时与原生图的分工
  - to: acl-graph
    kind: builds-on
    note: 原生捕获模式决定回退后能否回放图
  - to: model-runner-v2
    kind: builds-on
    note: 执行器负责绑定模型、缓存和注意力元数据
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L743'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1645-L1682'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1567-L1592'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1755-L1771'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L381-L564'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1592-L1628'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/xlite/xlite.py#L325-L387'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/xlite/xlite.py#L764-L932'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/xlite/xlite.py#L628-L741'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/xlite/xlite.py#L510-L575'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/xlite/xlite_model_runner.py#L129-L186'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/xlite/xlite_worker.py#L25-L39'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_states/default.py#L660-L705'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1384-L1394'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/kv_cache/turboquant/config.py#L25-L44'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L329-L348'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/config_utils.py#L38-L50'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L354-L366'
---
## 为什么小段预填充也走了 Xlite？

假设最多同时解码 64 个请求，每个请求只产生一个词元。按解码规模预留 64 行空间后，一段只有 40 个词元的提示词也装得下。Xlite 用这一步要处理的行数选择执行路径，看到预填充请求并不会自动切回[原生图](../concepts/acl-graph.md)。

以下是安装 `xlite` 后的配置格式示例，未在 NPU 上运行。先用较小预算观察短批次。

```bash
vllm serve Qwen/Qwen3-8B --max-num-seqs 64 \
  --max-num-batched-tokens 2048 --block-size 128 \
  --additional-config '{"xlite_graph_config":{"enabled":true,"full_mode":false}}'
```

## 事实表

| `XliteGraphConfig` 子键 | 默认值 | 决定什么 |
| --- | --- | --- |
| `enabled` | `false` | 打开后执行专用前置检查，自动选择 Worker 时还要有标准 Worker 补丁能力 |
| `full_mode` | `false` | 关闭时按解码规模安排预算，开启时按整步调度上限预留。单独设置它不会打开 Xlite |

两个字段均为布尔值，未知子键会被拒绝。自动选择 Worker 的设备能力覆盖 A2、A3、A5，310P 缺少此能力。还要确认日志里选中了 `XliteModelRunnerV2`，模型架构和已安装的运行库也要匹配。

## 64 行与 2048 行差在哪里？

| 环节 | 按解码规模 | 全量模式 |
| --- | --- | --- |
| 预留容量 | 无投机、无额外调度限制时，示例为 64 | 使用 `max_num_batched_tokens`，示例为 2048 |
| 原生图 | 原生解码图档位设为 `NONE`，混合批次沿用可用的原生模式 | 原生混合图也设为 `NONE`，原生路径按逐算子模式处理 |
| 批次超过容量 | 回到原生模型，能否回放图取决于剩余图模式 | 额外告警一次，再回到原生模型 |

启用投机解码时，要逐个考虑可能的活跃请求数。对每个数量，取“请求数乘每请求查询长度”“调度器可调度上限”“批量上限减去草稿占用的槽位”三者中最小的值，再从这些结果中取最大值。请求数优先取 `max_num_active_seqs` 的上限，缺省用 `max_num_seqs`。两种模式最终都向上对齐到张量并行度的倍数。

分流优先看数据并行组内的最大词元数，图模式可能包含填充。两副本分别有 40 和 80 行时，若预算为 64，两边一起回退。若改为 2048 行，二者都能走 Xlite，但常驻隐藏状态缓冲就从 64 行扩大到 2048 行，每个需要捕获的辅助层还要再分一份。这里的 32 倍只描述这些缓冲的行数。

## 哪些配置会被拒绝？

| 检查位置 | 限制与处理 |
| --- | --- |
| 流水线和投机方法 | 流水线并行度须为 1。只接受 `mtp`、`eagle3`、`extract_hidden_states`、`dflash`、`dspark`、`draft_model`，最后一项另有兼容性警告。需要辅助层但模型无默认值时须指定层号 |
| KV 块大小 | 推荐 128，前置检查对其他值只告警。通用刷新分支会把超过 128 的值调回 128，混合模型提前返回，另按模型规则定块 |
| 缓存量化 | 稀疏主缓存或索引缓存使用 `fp8`、`int8` 时执行器记录不支持 C8 的错误日志。打包 SFA 的 TurboQuant 校验直接抛 `ValueError` |
| 运行时 | 张量池初始化失败会报错。显存分析通常绕过 Xlite，数据并行补位批次有专门处理。自适应验证的尾部耗时分析可能失真，需用真实请求复核 |

## 先核对模型配置的第一项架构名

适配器只查 `architectures[0]`。找不到就抛 `ValueError`，不会改试列表里的下一项。基线注册的架构如下。

| 注意力布局 | 可匹配的架构名 |
| --- | --- |
| 标准及多模态 | `LlamaForCausalLM`、`Qwen2ForCausalLM`、`Qwen3ForCausalLM`、`Qwen3VLForConditionalGeneration` |
| 混合专家 | `Qwen3MoeForCausalLM`、`Qwen3VLMoeForConditionalGeneration`、`Glm4MoeForCausalLM`、`MiniMaxM2ForCausalLM` |
| 多头潜在注意力（MLA） | `DeepseekV3ForCausalLM`、`Glm4MoeLiteForCausalLM` |
| 稀疏注意力（DSA） | `DeepseekV32ForCausalLM`、`GlmMoeDsaForCausalLM` |

标准适配器核对缓存末维与注意力头维度。MLA 用末维区分潜在向量与旋转位置向量，所以 `kv_lora_rank` 不能等于 `rope_head_dim`，旋转缓存转换时需要宽度为偶数的二维张量。DSA 还要求 `index_head_dim` 与前两者都不同，并按层核对缓存数量。

## 对照源码

- 两个子键和前置检查见 [C2][C17]，图模式、Worker 选择和设备能力见 [C3][C4][C5]。块大小见 [C6]。
- 官方安装与模式说明见 [S16]。预算细节、缓冲和逐批回退见 [C7][C8]。架构查找、适配器注册、标准缓存与辅助层见 [S18][C9][C10]。
- 执行器包装、缓存注册和预热旁路见 [C11][C12]，按组保留注意力元数据与分析告警见 [C13][C14]，TurboQuant 互斥见 [C15]。
- 示例假设每次解码至多 64 行、无额外草稿槽位 [A]。缓冲行数比例由 2048 除以 64 得到 [D]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["xlite_graph_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `XliteGraphConfig` |
| 默认表达式 | `dataclasses.field(default_factory=lambda: XliteGraphConfig())` |
| 定义 | `vllm_ascend/ascend_config.py:743` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

Lambdas defer class lookup until construction, after module initialization.

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.xlite_graph_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
