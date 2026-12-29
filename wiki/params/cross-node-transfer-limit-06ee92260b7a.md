---
id: cross-node-transfer-limit-06ee92260b7a
title: cross_node_transfer_limit
type: param
summary: >-
  STAIR 单层一轮规划里每个节点跨节点发出与接收专家搬运的各自上限：-1 不限，0 禁止跨节点，正整数按节点双向封顶。声明默认 -1；未显式指定通信器而自动回退 torch_gloo 时，仅将未显式配置的限额收紧为 1。
aliases:
  - stair_config.cross_node_transfer_limit
  - 跨节点专家搬运上限
  - 跨机搬运限额
  - STAIR cross node transfer limit
origin: seed
evidence: C
verified: [releases/v0.34.0]
updated: '2026-12-29'
legacyAnchors:
  一句话: 它管什么声明默认与-gloo-回退收紧的区别
  为什么存在: 为什么按节点双向封顶与打平排序规则
  开了的代价: 调紧放宽与多键耦合边界
  调紧放宽的代价与放到-glm-双机: 跨两台机器交换一对专家要搬多少权重
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L222'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L222-L252'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/policy/stair.py#L680-L738'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/policy/stair.py#L739-L842'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/policy/stair.py#L1183-L1218'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_eplb.py#L162-L249'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L270-L301'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/policy/stair.py#L24'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
relations:
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 这是 stair_config 下的跨节点搬运限额子键；STAIR 四步规划与 Gloo 回退收紧机制见父参数页
  - to: eplb
    kind: builds-on
    note: 单层跨节点重排搬运的是 EPLB 管理的 MoE 专家权重，搬运代价与循环流程见 EPLB 页
  - to: ascend-config-system
    kind: builds-on
    note: 该键嵌在 additional_config.eplb_config.stair_config 下，配置层级与校验遵循 AscendConfig 体系
  - to: hardware-devices
    kind: builds-on
    note: 按节点而非单卡双向封顶的动机在于同机卡间与跨机网络链路的带宽差异，硬件拓扑规格见该页
---
## 它管什么，声明默认与 Gloo 回退收紧的区别？

**`cross_node_transfer_limit` 给每台机器（每个节点）设了两个独立的跨机额度：单层一轮 STAIR（昇腾默认动态专家负载均衡规划算法）规划里，本机往外机最多发出几份专家权重，以及从外机最多接收几份专家权重。**

只要新摆法需要从另一台机器的源卡拷贝本卡没有的专家，源节点计 `1` 次跨机发出，目标节点计 `1` 次跨机接收；同一台机器内的卡间搬运不消耗这两个额度。它是 [stair_config](stair-config-cca9e594a052.md) 下的整数参数（服务于 [Model Runner V2（MRv2）](../concepts/model-runner-v2.md) 的动态 [EPLB（专家并行负载均衡）](../concepts/eplb.md)），三档取值如下：

- `-1`：取消这道跨节点次数封顶；
- `0`：完全禁止跨节点搬运（禁止从外机引入本机当前没有的专家，只允许在机内重排或扩增本机已有专家副本）；
- 正整数：按节点对跨机收、发分别封顶。

**运行边界（显式配置 vs 自动回退收紧）**：本键声明默认为 `-1`。若用户未在上游 `--eplb-config`（并非 `--additional-config` 里的 `eplb_config`）中显式配置 `communicator`，且全组 **HIXL**（昇腾高速单边内存直传引擎）探查未达成一致而自动回退到 CPU `torch_gloo` 通信后端，系统只会把**用户未显式填写**的本限额收紧为 `1`；用户手写的 `0`、`-1` 或正整数，以及在上游 `--eplb-config` 显式指定 `communicator` 的部署均原样保留、不走自动收紧（启用条件见 [stair_config](stair-config-cca9e594a052.md)）。

## 事实表

多机调整 `cross_node_transfer_limit` 前，先核对合法取值（允许 `0`）、节点计数规则与平局偏好：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]["cross_node_transfer_limit"]`（`int = -1`） | 声明默认不限跨机次数；自动回退 `torch_gloo` 时未显式设置项会自动收紧为 `1` |
| 合法取值 | 整数且 `≥ -1`（拒绝布尔值，`< -1` 抛 `ValueError`） | 与 [rank_transfer_limit](rank-transfer-limit-99529b37d91d.md) 不同，此处 **`0` 合法**（完全禁止跨节点搬运） |
| 计数单位与全局上界 | 按**节点**分别计「跨机发出」和「跨机接收」；非负上限下单层一轮全局最多 `节点数 × 上限` 次 | 有效限额为 `1`、两台机器时，单层一轮全局至多 2 次跨机搬运（双向对调一对） |
| 单节点部署 | 所有卡节点编号相同，跨机计数恒为 `0` | 单机多卡部署中改动本参数没有任何作用 |
| 超限淘汰与平局偏好 | 超限无解的候选作废（全层无解则保持不动）；平均峰均比差在 `1e-9` 内时优先选跨节点搬运更少的 | 即使写 `-1`，规划器在均衡效果打平时仍优先走同机卡间搬运 |

## 为什么按节点双向封顶，与打平排序规则

同机卡间高速互联与跨机网络链路的带宽相差悬殊（见 [硬件页官方带宽规格](../concepts/hardware-devices.md#官方带宽规格能说明什么)），同一份专家权重跨机拷贝耗时显著更长。由于跨机流量最终汇集到整台机器对外的机间网卡，STAIR 在按卡封顶的 [rank_transfer_limit](rank-transfer-limit-99529b37d91d.md) 之外，直接以**节点**为单位对跨机收发分别限流。

即使未触碰跨节点上限，STAIR 在候选裁决中依然把跨机器搬运视为成本最高的一类迁移：

1. 先淘汰预测平均峰均比或加权 p95 峰均比（各段峰均比升序按段样本数累计取 95% 位置）劣于现状的候选；
2. 对预测平均峰均比距最小值不超过内部绝对容差 `1e-9` 的近似并列候选，依次按**跨节点迁移次数**、同节点跨卡迁移次数、目标专家编号、来源 rank（分布式执行成员编号）、来源槽位编号取较小者。这组规则保证同等均衡度下的确定性偏好，不构成不同链路的实测耗时数据。

```wiki-diagram
file: param-stair-transfer-limits
```

用 **2 台机器 × 2 卡**（节点 0 含 `R0, R1`，节点 1 含 `R2, R3`）的示意算例，把「按卡计数」和「按节点计数」两套独立账本并排对照（设 `rank_transfer_limit = 2`、`cross_node_transfer_limit = 1`）：

| 候选搬运组合（单层一轮示意） | 每卡额度（上限 `2`） | 节点 0（跨机收 / 发，上限 `1`） | 节点 1（跨机收 / 发，上限 `1`） | 裁决结果 |
| --- | --- | --- | --- | --- |
| ① `R2 → R0` 且 `R3 → R1`（同向两笔跨机） | 4 张卡各占 `1 ≤ 2` | `2 / 0`（**收超限**） | `0 / 2`（**发超限**） | **拒绝**（虽每卡未满，节点超限） |
| ② `R2 → R0` 且 `R1 → R3`（双向各一笔对调） | 4 张卡各占 `1 ≤ 2` | `1 / 1`（通过） | `1 / 1`（通过） | **允许**（全局达 $2 \times 1 = 2$ 次上限） |
| ③ `R2 → R0` 且机内 `R0 ↔ R1` | `R0` 收 2 发 1、`R1` 收 1 发 1（均 `≤ 2`） | `1 / 0`（机内不计跨机） | `0 / 1`（通过） | **允许**（机内搬运不消耗跨节点额度） |

## 调紧放宽与多键耦合边界

以下方向与上界分析基于源码规则推导，尚无不同跨节点限额下的实际搬运耗时与均衡度实测对照。

- **调小（往 `0` 靠）**：可行摆法收窄，跨机偏斜收敛变慢。设为 `0` 时完全禁止引入外机专家（有冗余槽位允许扩增本机专家覆盖其他槽位时，本机去重专家集合会缩小；零冗余下集合不变），若热点专家全挤在同一台机器上，就无法靠跨机迁出分摊负载。
- **调大（或写 `-1`）**：放宽跨机搬运上限，同时可能增加单轮机间链路的传输字节与等待时间。注意写 `-1` 只取消跨节点次数封顶，来源与目标卡的 [rank_transfer_limit](rank-transfer-limit-99529b37d91d.md) 依然生效。
- **与其他 STAIR 字段的耦合**：候选必须同时满足每卡限额与跨节点限额；限额越紧，**LPT**（最长任务优先，按风险从重到轻优先摆进最轻卡）贪心选卡越易碰壁，[placement_search_backtrack_limit](placement-search-backtrack-limit-82b03cef98b0.md) 回溯预算也越容易耗尽。

## 跨两台机器交换一对专家要搬多少权重

在两台机器跨节点部署的零冗余 MoE 拓扑下（每专家仅 1 份，跨机调整只能成对交换物理位置），考察**有效 `cross_node_transfer_limit = 1`** 的情形（显式设为 `1` 或自动回退 `torch_gloo` 收紧为 `1`；声明默认 `-1` 本身不设此封顶）：

- **双向各一笔恰好用满额度**：跨两台机器对调一对专家时，节点 0 发 `1` 份、收 `1` 份，节点 1 同样发 `1` 份、收 `1` 份，单层一轮最多只能跨机器对调这一对专家（共 `2` 次跨机搬运）。
- **机间链路字节估算**：设单层单个路由专家的权重体积为 $W$（取决于模型中间维与量化位宽，例如 BF16 下 `Qwen3-30B-A3B` 单路由专家权重约 $3 \times 2048 \times 768 \times 2\text{ B} \approx 9\text{ MiB}$，大模型双机 W8A8 单专家权重账另见 [GLM 并行与通信分册](../concepts/glm-5-3-flash-parallel-comm.md)），跨机交换一对专家每层每轮至多向机间链路发送 **$2W$** 权重载荷；若多个热门专家集中在同一台机器上，受限于有效限额 `1`，需要跨越多个规划周期逐对迁出。

## 对照源码

- **字段、校验与 Gloo 收紧（`v0.34.0` 基线）**：`StairConfig.cross_node_transfer_limit` 声明与 `≥ -1` 校验见 `ascend_config.py#L222-L252` [C1][C2]；未指定 `communicator` 且 HIXL 共识失败回退 `torch_gloo` 时仅收紧未显式填写项见 `patch_eplb.py#L162-L249` [C6][!]。
- **节点额度与平局排序实现**：`_has_feasible_migration_sources` 与 `_migration_sources` 双向卡/节点额度匹配见 `stair.py#L680-L842` [C3][C4]；`plan_layer` 的 mean/p95 过滤与平局排序（优先少跨节点）见 `stair.py#L1183-L1218` [C5]，容差 `1e-9` 见 `stair.py#L24` [C8]。
- **推导与推断边界**：全局上界 `节点数 × 上限`、单节点不生效、写 `0` 禁止从外机引入本机当前没有的专家以及双机单层至多对调一对（$2W$）均为静态推导 [D]；按节点而非按卡计数的出口链路解释为工程推断 [I]。
- **官方文档**：`v0.34.0` 官方文档 `expert_parallelism_load_balancer.md#L270-L301` 列出默认 `-1`、范围 `-1` 或非负整数，并给出 `cross_node_transfer_limit: 0` 示例 [S7]。
- **待核**：本工作区无 NPU 实机环境，尚无不同跨节点限额下的实际跨机传输耗时与均衡度实测对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `StairConfig.cross_node_transfer_limit` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["eplb_config"]["stair_config"]["cross_node_transfer_limit"]` |
| 所属类 | `StairConfig` |
| 类型 | `int` |
| 默认表达式 | `-1` |
| 定义 | `vllm_ascend/ascend_config.py:222` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.cross_node_transfer_limit < -1:
    raise ValueError('stair_config.cross_node_transfer_limit must be at least -1')
````
