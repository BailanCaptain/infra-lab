---
id: glm-mlp-version-source
title: GLM 稠密 MLP 固定版本源码摘录
type: source
summary: >-
  归档历史快照（baa023ad 与 7d825229）中 Glm5NextMLP 的固定源码摘录，记录激活限制与序列并行边界，并与显式例外 B 的 GLM 双机基线（db701c1f / 0fc695fc）明确区分；现行 v0.30.0（c09d3e20）起尚未补核，故 verified 留空。
legacyAnchors:
  四个版本的材料覆盖范围是什么: 归档快照的覆盖范围与现行基线边界
  main-的激活与投影能确认到哪一步: 历史快照的激活与投影能确认到哪一步
aliases:
  - Glm5NextMLP
  - GLM MLP
  - SiluAndMul
  - SiluAndMulWithClamp
  - disable_tp
  - reduce_results
chapters:
  - '10'
order: 10
sources:
  - 'vllm-ascend@baa023ad:vllm_ascend/models/glm5next/model.py#L90-L138'
  - 'vllm-ascend@baa023ad:vllm_ascend/models/glm5next/model.py#L324-L350'
  - 'vllm-ascend@baa023ad:vllm_ascend/models/glm5next/model.py#L448-L478'
  - >-
    raw:sha256-fb671972d077410f2572579449239242a0ef395f3523de18d57abac7d5a7115e.md#L1-L115
  - >-
    vllm-ascend@baa023ada41a5b889cac6249845a688aab130892:vllm_ascend/models/glm5next/model.py#L108-L123
  - >-
    raw:sha256-f67ddc529e2a3037101bc7e788502201ab0ec9444040816807c9f645d4a28208.md#L1-L134
  - >-
    https://huggingface.co/zai-org/GLM-5.3-Flash/blob/690b705278a3a58e538fcb37c2ca8b5f9511213c/config.json
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L1403-L1442'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L2105-L2131'
  - 'vllm@0fc695fc:vllm/model_executor/layers/activation.py#L154-L184'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/activation.py#L46-L56'
  - 'vllm-ascend@7d825229:vllm_ascend/models/glm5next/model.py#L90-L138'
  - 'vllm-ascend@7d825229:vllm_ascend/models/glm5next/model.py#L324-L350'
  - 'vllm-ascend@7d825229:vllm_ascend/models/glm5next/model.py#L448-L478'
verified: []
evidence: C
relations:
  - to: mlp-residual-norm
    kind: builds-on
    note: 激活检查和投影参数的摘录以该页的前馈计算解释为基础
  - to: sequence-parallel
    kind: builds-on
    note: 区分位置分片与权重分片，才能理解稠密模块的局部通信边界
  - to: glm-5-3-flash
    kind: builds-on
    note: 该源码摘录对应 GLM-5.3-Flash 的前 3 层稠密 MLP 模块，整模型 45 层结构分布见模型页
  - to: layers-and-hidden
    kind: builds-on
    note: 外层 mHC 多路残差混合与 SP 的 all-gather / reduce-scatter 衔接边界依赖该页说明的残差流结构
contradicts: []
updated: '2026-11-01'
rawSources:
  - >-
    raw/sha256-5a90f64fa82c9472ef5de2ac2b63ff137b4b161bcbc09c14514c090c5a9c09bc.md
  - >-
    raw/sha256-f67ddc529e2a3037101bc7e788502201ab0ec9444040816807c9f645d4a28208.md
  - >-
    raw/sha256-fb671972d077410f2572579449239242a0ef395f3523de18d57abac7d5a7115e.md
---

## 这份摘录核对了什么？

本页保存 `Glm5NextMLP` 的固定版本源码摘录，供[前馈计算教学页](../concepts/mlp-residual-norm.md)对照核验。多层感知机（MLP）是对每个输入位置独立施加的稠密前馈变换；这里核对的是稠密前馈模块，不是按路由器挑选专家的混合专家（MoE）路径。

原摘录日期为 2026-10-07，不是代码提交日期。本档同时留存两类历史证据：一类是早期开发快照（`baa023ad` 与过渡快照 `7d825229`）中 `vllm_ascend/models/glm5next/model.py` 的稠密模块实现；另一类是显式例外 B（历史双机镜像的 Ascend 源码复制层 `db701c1f` 配上游 `vllm@0fc695fc`）中的 `glm5_next.py` 与限幅激活实现。线性层底层存储、其他模型入口和实际运行日志不在这些摘录的证明范围内。由于尚未对全站现行默认主基线 `v0.30.0`（`c09d3e20`）及后续活跃版本窗口重新补核本档区间，页头 `verified` 暂留空。

## 归档快照的覆盖范围与现行基线边界

| 归档对象 | 对应路径与提交 | 本档证明范围与边界 |
|---|---|---|
| 显式例外 B（GLM 双机基线） | `vllm_ascend/models/glm5_next.py`（`db701c1f`）配 `vllm@0fc695fc` | 对应 GLM-5.3-Flash 固定配置（前 3 层稠密、后 42 层 MoE、`swiglu_limit=10`）的 `AscendGlm5NextMLP` 与限幅激活实现 |
| 早期上游模块摘录 | `vllm_ascend/models/glm5next/model.py`（`baa023ad` 与过渡快照 `7d825229`） | 两份快照的三个摘录区间逐字一致，提供 `Glm5NextMLP` 激活检查、稠密/MoE 分支与序列并行调用顺序 |
| 全站现行四版本窗口 | [`v0.30.0` 正式版（`c09d3e20`）](../concepts/v030-release-baseline.md) 至 `main`（`9228f19e`） | 本档尚未对现行四版本重新逐行补核，查阅现行通用前馈机制与版本差异请回到[前馈计算教学页](../concepts/mlp-residual-norm.md) |

上表是历史材料的覆盖边界，不是完整的功能支持表。早期旧分支未出现某一路径，只说明该快照里没有同名文件，不能据此反向断言整个功能不存在；外围配置、后端与设备支持仍须按目标版本分别核对。

## 历史快照的激活与投影能确认到哪一步？

在历史快照 `baa023ad` 与 `7d825229` 中，`hidden_act` 仅接受字符串 `"silu"`（Sigmoid 线性单元激活函数）。传入其他值会抛 `ValueError`，报错文本为 `Unsupported activation: {hidden_act}. Only silu is supported for now.`。`swiglu_limit` 非 `None` 时选择 `SiluAndMulWithClamp`，否则选择 `SiluAndMul`。原摘录只覆盖组件选择；限幅计算的定义与固定部署实现已另核于[前馈计算教学页](../concepts/mlp-residual-norm.md)，不能仅凭组件名推导公式。

前向顺序是输入投影 `gate_up_proj`、所选激活组件、输出投影 `down_proj`。输入投影从 `hidden_size` 映射到两个 `intermediate_size` 宽度，输出投影从 `intermediate_size` 映射回 `hidden_size`；两者均传入 `bias=False`。

两个投影接收同一个量化配置。这里的维度是线性层的逻辑构造维度；每卡实际保存的权重布局，还取决于是否启用张量并行（TP）及量化层的存储实现。

两份历史快照的稠密路径选择也已核对：当前层索引在 `config.mlp_layer_types` 范围内时取对应项，越界则沿用最后一项，列表为空时回退为 `"sparse"`。只有 `self.is_moe` 为真、`self.num_experts` 非 `None` 且所选类型为 `"sparse"` 时才构造 `Glm5NextMoE`，其余情况构造 `Glm5NextMLP`。具体模型的层分布仍须代入配置，不能仅凭这段通用分支推断。

## 序列并行设置说明了什么通信边界？

张量并行（TP）把一次矩阵计算按权重维切分到多张卡；[序列并行（SP）](../concepts/sequence-parallel.md)在此处按序列位置把输入和输出分摊到各卡。rank 是通信组内的成员编号。

模块注释声明，开启 SP 时输入、输出按位置分片而权重完整复制，因此模块内部不需要集合通信；关闭 SP 时使用标准 TP，并在末尾做归约。构造参数与该声明相配：两个投影都接收 `disable_tp=is_sequence_parallel`，输出投影还接收 `reduce_results`。该参数默认 `True`，调用者可以覆盖，因此不能将注释概括成“非 SP 时无条件在本模块归约”。

解码层的稠密分支显式传入 `is_sequence_parallel=self.is_sequence_parallel` 与 `reduce_results=not self.is_sequence_parallel`。因此 SP 开启时会同时关闭线性投影的 TP 切分与模块末尾归约；非 SP 时则保留 TP 切分并请求输出归约。底层线性层定义没有提供，本页不进一步认证权重加载、量化布局或通信实现。

在外层流形约束超连接（mHC，四路残差混合与写回）路径中，SP 开启时会先做全收集（`sp_all_gather(x)`）把各卡分担的位置拼全，按 `positions.shape[0]` 截取送入注意力层；注意力输出再经归约散射（`sp_reduce_scatter`）切回各卡，随后依次经过注意力后混合、前馈前混合、输入均方根归一化（RMSNorm）与前馈模块。

这段已核执行顺序说明，稠密 MLP 的局部通信声明不能扩展为「整层没有通信」；通信函数内部实现、实际张量布局与传输字节数也不由这段调用代码证明。

## 后续修订还缺什么材料？

现行 `v0.30.0`（`c09d3e20`）及后续版本中的模型注册、其他入口与替代实现，以及线性层底层布局与通信函数内部行为均不在原三个历史摘录区间内。相关教学解释统一见[前馈计算](../concepts/mlp-residual-norm.md)、[序列并行](../concepts/sequence-parallel.md)和[层与隐藏向量](../concepts/layers-and-hidden.md)，不能把本页材料范围误作整个知识库的证据缺口。

[GLM-5.3-Flash](../concepts/glm-5-3-flash.md) 的固定配置 `690b7052` 与执行侧 `db701c1f` 对应显式例外 B 历史双机基线：45 个主干层为前 3 层 dense、后 42 层 sparse，`swiglu_limit=10`。旧类调用处在缺少 `mlp_layer_types` 时按 `first_k_dense_replace` 回退选择 `AscendGlm5NextMLP` 或 MoE，并沿用构造器的 SP 默认参数。稠密激活由该限幅参数选出：限幅组件中 gate 只限上界、up 限上下界，随后算 $\text{SiLU}(\text{gate}) \times \text{up}$。

完整条件及组件注册、分发边界见[前馈计算教学页](../concepts/mlp-residual-norm.md)。早期历史快照摘录不能替代显式例外 B 双机部署基线，也不证明最终安装环境采用了哪个算子实现或获得了性能收益。

逐字摘录见[源码摘录](../raw/sha256-5a90f64fa82c9472ef5de2ac2b63ff137b4b161bcbc09c14514c090c5a9c09bc.md)。

## 对照源码

- **早期上游快照 `baa023ad` 的 `Glm5NextMLP`、层分支与 mHC/SP 顺序**：`vllm_ascend/models/glm5next/model.py#L90-L138`、`#L108-L123`、`#L324-L350`、`#L448-L478`。[C1][C2][C3][C5]
- **历史过渡快照 `7d825229` 的一致对照**：`vllm_ascend/models/glm5next/model.py` 对应三个区间与 `baa023ad` 逐字相同。[C12][C13][C14]
- **本地固化 `raw` 历史摘录快照与 GLM-5.3-Flash 官方配置 `690b7052`**：对应本档路径材料与 45 层前 3 稠密配置记录。[S4][S6][S7]
- **显式例外 B 历史双机基线（`vllm-ascend@db701c1f` + `vllm@0fc695fc`）**：`glm5_next.py` 中的 `AscendGlm5NextMLP` 构造、分支回退，以及上游与昇腾侧 `SiluAndMul` / `SiluAndMulWithClamp` 限幅激活实现；不能把 `baa023ad` 才有的 `hidden_act` 显式报错检查套到旧类上。[C8][C9][C10][C11][!]
