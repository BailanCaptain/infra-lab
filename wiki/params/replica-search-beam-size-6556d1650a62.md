---
id: replica-search-beam-size-6556d1650a62
title: replica_search_beam_size
type: param
origin: seed
evidence: C
summary: >-
  STAIR 副本数搜索的束宽：每段展开后保留的最多候选状态数、最终生成的目标副本数上限，以及真正进入带约束 LPT 摆放的候选上限；默认 64，合法范围 1–128。注意设为 1 时唯一位置会被强制保留的「份数不变」占满，等于关闭副本数调整。
aliases:
  - stair_config.replica_search_beam_size
  - 副本搜索束宽
  - STAIR 束宽
  - STAIR replica search beam size
relations:
  - to: replica-search-num-stages-e4b10925ff97
    kind: builds-on
    note: 副本数搜索的完整走法（分组、逐组选择、从现状挪向目标）写在那一页，本页只讲「每次留几个」
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 这是 stair_config 的一个子键；搜索规模的推导与配置入口都在父参数页
  - to: ascend-config-system
    kind: builds-on
    note: 该参数嵌套在 AscendConfig 的 EPLB 子配置中，依赖分层解析与校验机制
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 它管什么束宽在三处起作用
  为什么存在: 为什么用粗分数截断并强制保留份数不变
  开了的代价: 调大调小的代价、写 1 陷阱与零冗余边界
  调大调小的代价写-1-陷阱与放到-glm-双机: 调大调小的代价、写 1 陷阱与零冗余边界
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L224'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L224-L258'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L474-L533'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L587-L641'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1157-L1189'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/eplb.py#L37-L60'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L437-L456'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它管什么，束宽在三处起作用？

`replica_search_beam_size` 是 [stair_config](stair-config-cca9e594a052.md) 下的整数参数（默认 `64`，合法范围 `1–128`），控制 **STAIR**（[Model Runner V2（MRv2）](../concepts/model-runner-v2.md) 默认的动态 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 规划算法）在副本数束搜索（beam search，每步只保留得分靠前的若干状态继续展开的搜索策略）中**每步最多留下多少个候选状态**。**尤其注意：为节省 CPU 开销下调时千万别写成 `1`（至少设为 `2`）——设为 `1` 会把唯一候选位让给强制保留的「当前副本份数不变」，不再尝试任何新副本份数，只剩重摆物理位置的作用。**

束搜索每展开一步都会产生大量备选，只按粗分数保留排名靠前的若干个继续往下走，其余当场淘汰。在 STAIR 中，它同时卡住三处上限：

1. **每个搜索阶段展开后**保留的唯一部分状态数；
2. **所有阶段结束后**产出的目标副本份数候选数；
3. **从现状朝目标增量挪动后**、真正送入带约束 **LPT**（最长任务优先，按风险从高到低优先摆进最轻卡）摆放的最终候选数。

第三处直接决定规划成本：带约束 LPT 会对每个最终候选各跑一次摆放（逐份更新同卡协方差，必要时执行有界回溯），因此束宽就是「单层每轮最多跑几次带约束摆放」。副本数搜索的完整走法见 [replica_search_num_stages](replica-search-num-stages-e4b10925ff97.md#副本数搜索完整走法与手算例子)（启用前提见 [stair_config](stair-config-cca9e594a052.md)）。

## 事实表

调整 `replica_search_beam_size` 前，先核对三处截断位置与「份数不变」强制保留规则：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]["replica_search_beam_size"]`（`int = 64`） | 每层每轮至多进入 64 次带约束 LPT 摆放 |
| 合法取值 | 整数 `1–128`（拒绝布尔值，越界抛 `ValueError`） | `0` 不合法，不能靠写 `0` 关闭搜索 |
| 排序粗分数 | 按 `max(专家风险 ÷ 副本份数)` 升序保留，同分按份数向量的字典序破平局 | 这是摆放前的粗分数，真实峰均比要等摆放完成后才计算 |
| 「份数不变」保留位 | 进入摆放前截断至 `beam_size` 后，若「保持当前副本份数」不在列表中，强制替换最后一个候选 | 束宽为 `n` 时，真正改变了副本份数的候选至多 `n - 1` 个 |
| 设为 `1` 的陷阱 | 唯一候选位被「份数不变」强制占去，不再尝试任何新副本份数（仍可重摆物理卡位） | 既想压缩搜索开销又想保留副本数调整，**至少应设为 `2`** |
| 与阶段数、半径的关系 | 单段展开上限 `= 束宽 × (2 × 半径 + 1)` | 束宽同时线性放大搜索展开与最终 LPT 摆放两端的 CPU 开销 |

## 为什么用粗分数截断，并强制保留“份数不变”？

副本数搜索每推进一个阶段，每个现有状态都会按 [replica_search_radius](replica-search-radius-cd3118b5aae5.md) 尝试多个预算值；若不加截断，状态数会在几段后呈指数爆炸。束宽是最直接的闸门：每段只过滤保留能补齐的唯一状态并按粗分数截断，使搜索规模随阶段数近似线性增长而非指数增长。

```wiki-diagram
file: param-stair-replica-search-tree
```

**为何先用粗分数、再留较宽束宽？** 截断依据的是粗分数（单份副本扛的最大风险），而非摆完后的真实预测峰均比——给每个中间状态都跑一遍带约束 LPT 摆放开销过高。留出较宽束宽，是为了让「粗分数略差、但受槽位、协方差与搬运限额约束后摆出来反而更均衡」的份数方案有机会进入最终对比。

同时，STAIR 在最后一次截断后强制保证「保持当前副本份数不变」留在候选池中：这样每轮至少会把「只换专家位置、不改副本份数」的方案纳入对比，避免因为粗分数排序把不改份数的可行方案提前淘汰。

## 调大调小的代价、写 1 陷阱与零冗余边界

以下方向分析基于源码搜索与去重逻辑，尚缺相同负载下不同束宽的设备耗时与均衡度实测对照。

| 调参方向 | 候选与效果变化 | CPU 开销与关键注意 |
| --- | --- | --- |
| 调大（往 `128` 靠） | 粗分数略逊但在真实约束下更优的方案更易保留 | 搜索展开上界与最终 LPT 摆放上界同时放大（默认总展开 `1,394` 次上界见 [stair_config](stair-config-cca9e594a052.md#搜索开销通信器回退收紧与零冗余边界)，单次摆放最多消耗 [placement_search_backtrack_limit](placement-search-backtrack-limit-82b03cef98b0.md) 次回溯）；因中间去重且失败摆放会跳过，耗时不与束宽呈固定倍数 |
| 调小（往 `2` 靠） | 搜索越贴近纯贪心 | 粗分数略逊但在实际卡位约束下更优的方案更易提前淘汰 |
| **写 `1`（陷阱）** | 唯一席位被强制保留的「份数不变」顶替，STAIR 永不调整副本份数（仍可重摆物理位置） | 想要最小搜索开销又保留副本数调整，**至少应设为 `2`** |

- **零冗余槽位边界**：没有冗余专家位（`num_redundant_experts = 0`）时，最终只有「每专家 `1` 份」这一套副本数，调束宽不会扩大候选集合；这唯一候选仍会进入 `1` 次带约束 LPT 试摆物理卡位。

## 对照源码

- **字段、三处截断与「份数不变」兜底（`v0.30.0` 基线）**：`StairConfig.replica_search_beam_size` 声明与 `1..128` 校验见 `ascend_config.py#L224-L258` [C1][C2]；MRv2 控制器接入见 `worker/v2/eplb.py#L37-L60` [C6]；阶段展开去重与截断见 `stair.py#L474-L533` [C3]，目标截断与增量候选覆写 `selected[-1] = current` 强制保留当前份数见 `stair.py#L587-L641` [C4][!]，候选循环与跳过失败摆放见 `stair.py#L1157-L1189` [C5]。
- **推导与推断边界**：写 `1` 锁死副本数、指数增长截断与零冗余退化为单候选均为静态推导 [D]；带约束摆放相对副本数搜索更重及束宽与耗时无固定倍数关系为工程推断 [I]。
- **官方文档**：`v0.30.0` 官方文档 `expert_parallelism_load_balancer.md#L437-L456` 列出默认 `64` 与范围 `1–128` [S7]。
- **待核**：本工作区无 NPU 实机环境，尚无副本数搜索与带约束 LPT 摆放两端的真实耗时占比，以及不同束宽下的均衡度实测对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `StairConfig.replica_search_beam_size` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文与四版本演进对照。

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
| 标识 | `additional_config["eplb_config"]["stair_config"]["replica_search_beam_size"]` |
| 所属类 | `StairConfig` |
| 类型 | `int` |
| 默认表达式 | `64` |
| 定义 | `vllm_ascend/ascend_config.py:224` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if not 1 <= self.replica_search_beam_size <= 128:
    raise ValueError('stair_config.replica_search_beam_size must be between 1 and 128')
````
