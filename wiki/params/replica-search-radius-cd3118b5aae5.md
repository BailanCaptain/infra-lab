---
id: replica-search-radius-cd3118b5aae5
title: replica_search_radius
type: param
origin: seed
evidence: C
summary: >-
  STAIR 分阶段副本数搜索中每段的预算试探半径：以贪心分配给该组的额外副本位个数为中心，向少与多两侧各试至多本值个取值并按可行区间裁剪；默认 8，合法范围 0–32，设为 0 只试贪心中心预算（不关闭 EPLB）。
aliases:
  - stair_config.replica_search_radius
  - 副本搜索半径
  - STAIR 副本搜索半径
  - STAIR replica search radius
relations:
  - to: replica-search-num-stages-e4b10925ff97
    kind: builds-on
    note: 副本数搜索的完整走法（分组、逐组选择、从现状挪向目标）写在那一页，本页只讲「每次试几个取值」
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 这是 stair_config 的一个子键；搜索规模的推导与配置入口都在父参数页
  - to: ascend-config-system
    kind: builds-on
    note: 该参数必须嵌在 additional_config.eplb_config.stair_config 中，依赖 AscendConfig 的分层解析机制
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 它管什么每段试哪些预算值
  为什么存在: 为什么要在贪心附近试探与示意走读
  开了的代价: 半径增减的代价与零冗余边界
  半径增减的代价边界与放到-glm-双机: 半径增减的代价与零冗余边界
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L223'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L223-L256'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L465-L533'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1157-L1166'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/eplb.py#L37-L60'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L437-L456'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它管什么，每段试哪些预算值？

给热门专家分冗余副本时，**STAIR**（[Model Runner V2（MRv2）](../concepts/model-runner-v2.md) 默认的动态 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 规划算法）在每一组专家上都要先决定**「本组拿几个额外位置」**：规划器先看贪心规则会分给本组几个，再由 `replica_search_radius` 控制向少拿、多拿两侧各多试几种可能（超出可行范围的值直接裁掉）。

它是 [stair_config](stair-config-cca9e594a052.md) 下的整数参数，默认 `8`（每个状态在一组上至多试 $2 \times 8 + 1 = 17$ 个取值），合法范围 `0–32`。常规十几槽以内的冗余规模保持默认 `8` 即可覆盖大部分合法选择；设为 `0` 时只试贪心给的那一个数——不会关闭整个 EPLB，目标只剩纯贪心方案（从现状朝它增量挪动途中的中间步仍保留为候选）。完整搜索走法见 [replica_search_num_stages](replica-search-num-stages-e4b10925ff97.md#副本数搜索完整走法与手算例子)（启用前提见 [stair_config](stair-config-cca9e594a052.md)）。

## 事实表

调整 `replica_search_radius` 前，先核对合法预算裁剪区间以及设为 `0` 或超过冗余槽位数时的行为：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]["replica_search_radius"]`（`int = 8`） | 每个状态每段至多试探 $2 \times 8 + 1 = 17$ 个预算取值 |
| 合法取值 | 整数 `0–32`（拒绝布尔值，越界抛 `ValueError`） | `0` 合法，表示不向两侧试探，仅保留贪心中心预算 |
| 合法预算区间 | 下限 `= max(0, 待分位置数 - 后续各组可容纳数)`；上限 `= min(待分位置数, 本组可容纳数)` | 保证本段无论取何值，后续各组都能把剩余冗余位分完；越界一侧直接裁剪 |
| 设为 `0` 的效果 | 目标只剩纯贪心一个；从现状挪向它的中间步仍进入候选并按束宽截断 | 阶段数不再带来额外目标，但不关闭 EPLB 物理重排 |
| 半径超过待分位置数 | 合法区间至多含 `待分位置数 + 1` 个整数，再大半径不增加有效展开候选 | 冗余位少的部署中默认 `8` 已覆盖全部合法取值，继续调大只徒增距离循环检查 |

## 为什么要在贪心附近试探，与示意走读

贪心预算只看粗分数（每份副本平均扛多少风险），看不见每卡槽位容量、同卡专家负载共热协方差和搬运上限，因此贪心分出的副本份数未必在最终摆放时最均衡（来龙去脉见 [replica_search_num_stages](replica-search-num-stages-e4b10925ff97.md#副本数搜索完整走法与手算例子)）。`replica_search_radius` 决定「在贪心中心周围看多远」：本组每试一个不同预算，都会联动改变后续各组的贪心补齐结果，从而构造出多样化的副本份数候选。

```wiki-diagram
file: param-stair-replica-search-tree
```

如上图 B 区所示（教学示意，非实测）：假设某段还剩 `6` 个额外副本位待分，贪心分给本组 `4` 个，后续各组容量充足，因此合法区间为 `0–6`：

- **半径 `2`**：由近到远试 `4, 3, 5, 2, 6` 共 `5` 个取值；
- **半径 `8`**：区间两端早已到头，有效预算就是 `0–6` 全部 `7` 个。

所有有效预算展开后统一按粗分数排序再截断到 [replica_search_beam_size](replica-search-beam-size-6556d1650a62.md)，因此「由近到远」的枚举次序不影响最终留下的候选集合，只影响先算出谁。

## 半径增减的代价与零冗余边界

以下方向分析基于源码枚举逻辑推导，尚缺相同负载下不同半径的设备耗时与均衡度实测对照。

- **区分「循环检查次数」「合法预算数」与「实际展开次数」**：每状态每组至多对 `2 × 半径 + 1` 个合法预算做展开（默认 `8` 时至多 `17` 个，三次阶段展开总上界 `1,394` 次见 [stair_config](stair-config-cca9e594a052.md#搜索开销通信器回退收紧与零冗余边界)）。当待分额外位置很少时，合法预算数先封顶，真正跑两遍贪心分配的**实际展开次数**不再随半径增长；但 `_candidate_group_budgets` 仍会完整走完 `0..radius` 的距离**循环检查**再滤掉越界值，不会提前退出循环。
- **半径越小，备选越贴近贪心**：设为 `0` 时目标只剩纯贪心方案，送入摆放的仅是现状、纯贪心目标及中间过渡步，此时改阶段数也换不来新目标。
- **与束宽的配合**：半径决定每段生出多少预算候选，[replica_search_beam_size](replica-search-beam-size-6556d1650a62.md) 决定留下多少；半径很大而束宽很小时，大部分试探结果会被当场截掉。
- **零冗余槽位边界**：额外名额为零（`num_redundant_experts = 0`）时，扩大半径也只有预算 `0`。

## 对照源码

- **字段、裁剪与展开实现（`v0.30.0` 基线）**：`StairConfig.replica_search_radius` 声明与 `0..32` 校验见 `ascend_config.py#L223-L256` [C1][C2]；MRv2 控制器接入见 `worker/v2/eplb.py#L37-L60` [C5]；`_candidate_group_budgets` 遍历 `0..radius` 并按合法区间过滤、`_expand_replica_search_stage` 仅对有效预算展开见 `stair.py#L465-L533` [C3][!]，`plan_layer` 传入 `budget_radius` 见 `stair.py#L1157-L1166` [C4]。
- **推导核对**：写 `0` 只剩贪心目标、半径超过待分位置数不增有效候选、大半径配小束宽徒增打分以及零冗余仅试 `0` 均为静态推导 [D]。
- **官方文档**：`v0.30.0` 官方文档 `expert_parallelism_load_balancer.md#L437-L456` 记录默认 `8` 与范围 `0–32` [S6]。
- **待核**：本工作区无 NPU 实机环境，尚无不同 `replica_search_radius` 下的规划耗时与峰均比改善实测对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `StairConfig.replica_search_radius` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文与四版本演进对照。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `7f89bbb5` |
| main | 有 | `9228f19e` |

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["eplb_config"]["stair_config"]["replica_search_radius"]` |
| 所属类 | `StairConfig` |
| 类型 | `int` |
| 默认表达式 | `8` |
| 定义 | `vllm_ascend/ascend_config.py:223` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if not 0 <= self.replica_search_radius <= 32:
    raise ValueError('stair_config.replica_search_radius must be between 0 and 32')
````
