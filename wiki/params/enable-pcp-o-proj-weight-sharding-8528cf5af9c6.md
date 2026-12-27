---
id: enable-pcp-o-proj-weight-sharding-8528cf5af9c6
title: enable_pcp_o_proj_weight_sharding
type: param
summary: >-
  PCP>1 时在加载期按 PCP 组切分输出投影权重，每卡常驻 1/pcp_size；prefill 临时 all-gather，decode
  用本地片加 PCP all-reduce。默认 true，覆盖 SFA-PCP 与 DSA-PCP。
origin: seed
aliases:
  - PCP o_proj 权重分片
  - SFA-PCP O-proj 权重切分
  - o_proj weight switch
  - additional_config.enable_pcp_o_proj_weight_sharding
  - enable_pcp_o_proj_weight_sharding
legacyAnchors:
  一句话: 它怎么在 PCP 组内切 o_proj，和旧 layer_sharding 有何不同？
  为什么存在: 加载期缩片、prefill gather 与 decode all-reduce 的分工
  开了的代价: 通信代价、回退机制与部署边界
  通信代价硬约束回退机制与版本与-glm-边界: 通信代价、回退机制与部署边界
chapters:
  - '15'
verified:
  - releases/v0.30.0
evidence: C
updated: '2026-12-27'
relations:
  - to: context-parallel
    kind: builds-on
    note: 覆盖 SFA-PCP 与 DSA-PCP 两条预填充上下文并行路径，均须满足 PCP 后端条件，序列切法见该页
  - to: ascend-config-system
    kind: builds-on
    note: 读取函数缓存结果；正常配置工厂发布新单例时会清缓存，直接改旧对象不会触发重建
  - to: model-runner-v2
    kind: builds-on
    note: v0.30.0 / v0.32.0rc 须在 V2 model runner 下开启 PCP > 1 才触发输出投影加载期权重分片
contradicts: []
sources:
  - >-
    vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L581
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/context_parallel/sfa_cp.py#L80-L155'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/context_parallel/dsa_cp.py#L2585-L2655'
  - 'vllm-ascend@c09d3e20:vllm_ascend/weight_switch/linear.py#L42-L95'
  - 'vllm-ascend@c09d3e20:vllm_ascend/weight_switch/linear.py#L390-L470'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L240-L246'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1686-L1692'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1652-L1658'
  - >-
    vllm-ascend@c09d3e20:docs/source/user_guide/configuration/additional_config.md#L65
rawSources:
  - >-
    raw/sha256-1aa8655fe7ae8108619083e6d270af174771aee2760cba56fafd6c548c5514f8.md
  - >-
    raw/sha256-439f3d59c68ccbab5b7c12b7f491d8ac3c3e1a37dc972643dfd812e5f797f6a2.md
  - >-
    raw/sha256-79a5ae22b065a783af11ee034b70e8f7a2a05feeb4589e15b8dcd74952c8e662.md
  - >-
    raw/sha256-80f9325693f686699c926cb52fcbe2c1637294f0505b370c2046bc437e0a41ef.md
  - >-
    raw/sha256-921fbe7716cbd40fb8e821e8e7a64041b9406e2d298949703847854e5f605d34.md
  - >-
    raw/sha256-b17f872b722cef68e999ca7aa43b95a2dff9cb5b6bf88b1c6a737362adb80ea3.md
  - >-
    raw/sha256-b4c233521b02d2783805e7bb877b5cc54f0a1ce018f865c48fe3005500157cba.md
  - >-
    raw/sha256-b6dee85cabd61a407e769b3afe87cad9ebab694e8557acb71a692aba730e6c8a.md
  - >-
    raw/sha256-bb12681ba71dd7e1d6ac81a0dcc8f6eb79f44f0a62b8decbb7126f9e511359e3.md
  - >-
    raw/sha256-bba4b8ba16f2356784298f551ff30efd7aa1b9e1848d90d383e27b039bdd1e98.md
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
  - >-
    raw/sha256-f0620a0aa51e253e6317b8c200fef748f9a19d4f602343246dd853e3c06121e5.md
  - >-
    raw/sha256-ff36d627c1428c724f802b763def17644ceb02da03d51bf9b02c1ad282055f6e.md
---
## 它怎么在 PCP 组内切 o_proj，和旧 layer_sharding 有何不同？

这个开关把每张卡重复保存的注意力输出投影权重再切一刀：平时每卡只留 `1 / pcp_size` 分片，Prefill（预填充，处理输入提示词阶段）需要完整矩阵时临时拼齐，Decode（逐词生成阶段）则各卡先算本地切片再合并部分和。开启预填充上下文并行 PCP（[Context Parallel](../concepts/context-parallel.md)）后，序列虽已沿 token 维分给多张卡，但注意力输出投影（`o_proj` 或两级分解投影 `wo_a` / `wo_b`）默认仍按张量并行 TP（Tensor Parallel）复制给 PCP 组内每张卡；对 DeepSeek-V3.2 等大隐维模型，这是注意力层里最大的一块重复权重。

**与历史 `layer_sharding` 及旧 `enable_dsa_cp` 的区别**：
- 已移除的历史键 `layer_sharding` 按层号把不同层的整份权重轮流放到不同卡上，并接收自定义层名列表。本键则是**把同一层的输出投影沿 PCP 域再切一刀**，不接受任意层名列表（跨数据并行 DP 域的投影切分另由细粒度 TP 控制）。
- `enable_pcp_o_proj_weight_sharding` 默认 **`True`**，同时覆盖稀疏快速注意力上下文并行 **SFA-PCP**（Sparse Flash Attention PCP）的 `o_proj` 与动态稀疏注意力上下文并行 **DSA-PCP**（Dynamic Sparse Attention PCP）的 `wo_a` / `wo_b`；`v0.32.0rc` 起还在 DeepSeek V4.1 DSA 注意力路径的预热与输出投影中接入了底层 `projector` 的该开关。常规长序列 PCP 部署保持默认 `true` 即可省下输出投影显存；仅当小批短序列 Prefill 极其密集、整层权重 All-Gather（全收集）难以摊薄或做对照排障时，才显式传 `false`。注意这里的 **DSA-PCP** 是 PCP 后端，**不是** `enable_dsa_cp` 控制的旧 DSA-CP（后者走 `enable_dsa_cp_full_o_proj()`，不读取本键）。

## 事实表

开启 `PCP > 1` 前，可按以下维度核对本开关的生效范围、显存净省与回退行为：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["enable_pcp_o_proj_weight_sharding"]`（`bool = True`） | 默认开启；读取函数缓存结果，已加载权重不支持运行期热切换 |
| 生效模型与运行前提 | SFA-PCP、DSA-PCP（`v0.32.0rc+` 含 V4.1 DSA 挂载点）、`PCP > 1`；`v0.30.0`/`v0.32.0rc` 须启用 [Model Runner V2](../concepts/model-runner-v2.md) | 普通稠密/GQA 模型、`PCP = 1` 或旧 `enable_dsa_cp` 路径均不进入本逻辑 |
| 常驻显存与复用池 | 每卡仅常驻 `1 / pcp_size` 分片，完整 gather 缓冲挂在 `o_proj_full_pools` 按规格复用 | 同构层示意净省约为 `(1 - 1/PCP) × 单层 × 层数 - 1 份全量缓冲`（不同规格池键另计） |
| prefill / decode 分叉 | prefill 临时在 PCP 组内 All-Gather 完整权重；decode 算本地片再做 PCP All-Reduce | 小批频繁 prefill 需反复搬运固定大小权重；decode 则只归约与 token 数成正比的输出向量 |
| 整除与量化回退 | 要求本地分区输入维（或组数）可被 `pcp_size` 整除且量化方法支持 `WeightSwitchMixin` | 前置条件不满足时打印告警并自动回退为未切分权重，不中断启动 |

## 加载期缩片、prefill gather 与 decode all-reduce 的分工

```wiki-diagram
file: param-pcp-o-proj-sharding
```

核心切法沿行并行（row-parallel）线性层的输入维构造 `WeightSwitchConfig.from_group(get_pcp_group(), shard_axis="input")`，由两套机制保证它不是低效的「先全量加载再裁剪」：

1. **加载期直接缩片**：`prepare_layer_for_parallel_weight_load` 在 `model.load_weights` 之前把参数张量缩为 `原宽度 / pcp_size`，并替换 `weight_loader`。加载时按 `WeightLoadPartition.from_nested_groups(TP 组, PCP 组)` 直接从权重文件（checkpoint）读取本卡连续切片（V2 参数临时借用组合后的 `tp_rank` / `tp_size` 并在 `finally` 中恢复，预分片权重按形状取本地片）。这样无需先把整份 TP-local 权重装进该参数再裁切；但构造参数与其他临时缓冲仍占内存，整机加载峰值需另测。
2. **前向按阶段切换视图**：
   - **Prefill 阶段**：各 PCP 卡处理不同的 token 行，不能直接把不同 token 的部分和相加。前向会先在 PCP 组内 All-Gather 拼回完整投影权重（挂在 `o_proj_full_pools` 按规格复用），算完立即把参数视图切回本地分片。
   - **Decode 阶段**：Decode 的输入 token 在 PCP 各卡上相同，各卡直接用本地分片沿输入 `K` 维算出部分和，再经 PCP 组内 All-Reduce（按位置求和并同步结果）恢复 TP 本地结果。若启用了 TP 且满足 `reduce_results` 与 `tp_size > 1`，随后仍继续执行原有的 TP 组内 All-Reduce。

未量化整数示意（`PCP = 2`）：输入向量为 `[1, 2, 3, 4]`，单个输出的完整权重为 `[10, 20, 30, 40]`。Decode 时 rank 0 用前两项算 $1 \times 10 + 2 \times 20 = 50$，rank 1 用后两项算 $3 \times 30 + 4 \times 40 = 250$，PCP 组内 All-Reduce 相加得 `300`，与完整点积数学等价。实际运行中因浮点归约次序与量化路径差异，不保证逐位一致。

## 通信代价、回退机制与部署边界

- **Prefill 与 Decode 的通信权衡**：Decode 侧多一次 PCP 组内 All-Reduce，通信量随本步 token 数线性增长。Prefill 侧多一次 PCP 组内权重 All-Gather，每卡按固定权重规模净接收 $(1 - 1/\text{pcp\_size}) \times \text{本 TP 分片的输出投影权重}$（恢复为当前 TP rank 所需的完整 TP-local 矩阵；`TP = 1` 时即整层投影权重），因此小批量短序列 Prefill 频繁时最难摊平这笔固定开销。
- **整除约束、量化接口与回退机制**：SFA-PCP 要求本地分区输入维 `input_size_per_partition % pcp_size == 0`（DSA-PCP 要求本地组数 `n_local_groups` 可被 `pcp_size` 整除），且线性层量化方法须实现 `WeightSwitchMixin` 并声明 `supports_weight_switch` 为真（同一层重复安装加载器会抛 `Loader-time weight sharding has already been installed`）。前置检查不满足时，框架会打印告警并**回退为未切分权重**，因此「默认 `True`」并不保证每种量化方法最终都启用分片；`v0.32.0rc` 起 SFA-PCP 与 DSA-PCP 统一收拢至 `ParallelOProjection.prepare_weight_load()` 并捕获 `(RuntimeError, ValueError)` 告警回退（详见文末四版本演进对照）。
- **Runner 与并行边界**：`v0.30.0` 与 `v0.32.0rc` 要求 V2 model runner 才允许 `PCP > 1`（`v0.34.0+` 已统一为 V2）；`PCP = 1` 或走旧 `enable_dsa_cp` 路径时不触发本分片，`PCP + DCP`（预填充与解码双上下文并行）叠加组合仍待独立实测。历史双机算例因 `PCP = 1` 不进入本路径的边界见[固定双机的参数边界](../concepts/glm-5-3-flash-two-node.md#固定双机的参数边界)（TP8 行切形状见 [TP 页](../concepts/tensor-parallel.md#稀疏-mla头投影切开压缩历史逐卡复制)）。

## 对照源码

- **配置定义、缓存与运行前提**：`v0.30.0` 基线字段定义见 `ascend_config.py#L581` [C1]，读取函数与缓存清理见 `utils.py#L240-L246, #L1686-L1692` [C6][C7]，`PCP > 1` 要求 V2 runner 见 `platform.py#L1652-L1658` [C8]，官方配置表说明见 `additional_config.md#L65` [S9]。
- **加载期缩片、缓冲池与通信路径**：`weight_switch/linear.py#L42-L95, #L390-L470` 实现 `WeightSwitchConfig` 与 `prepare_layer_for_parallel_weight_load` [C4][C5]；`sfa_cp.py#L80-L155` 与 `dsa_cp.py#L2585-L2655` 分别负责 SFA-PCP 与 DSA-PCP 的前置检查回退、Prefill 权重拼装及 Decode 先 PCP 后 TP 的两级 All-Reduce [C2][C3]。
- **待核**：常驻 `1/pcp_size`、净省估式与小批 Prefill 权重 All-Gather 摊薄代价均为按切法推导，本仓库缺目标 NPU 的实际显存、时延对照与 `PCP+DCP` 组合端到端实测 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["enable_pcp_o_proj_weight_sharding"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `True` |
| 定义 | `vllm_ascend/ascend_config.py:581` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_pcp_o_proj_weight_sharding` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
