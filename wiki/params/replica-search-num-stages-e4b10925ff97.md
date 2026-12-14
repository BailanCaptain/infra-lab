---
id: replica-search-num-stages-e4b10925ff97
title: replica_search_num_stages
type: param
origin: seed
evidence: C
summary: >-
  STAIR 分阶段副本数搜索把按风险降序排列的专家切成的阶段组数：前面各组逐段探索额外副本预算，最后一组贪心补齐；默认 4，合法范围 1–8，实际组数取配置值与专家数的较小者，设为 1 时目标退化为纯贪心。
aliases:
  - stair_config.replica_search_num_stages
  - 副本搜索阶段数
  - STAIR 副本搜索阶段数
  - STAIR replica search stages
relations:
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 这是 stair_config 的一个子键；STAIR 一轮规划的四步、搜索规模的推导与配置入口都在父参数页
  - to: eplb
    kind: builds-on
    note: 冗余副本是什么、为什么热门专家要多放一份，在 EPLB 页
  - to: ascend-config-system
    kind: builds-on
    note: 该参数通过 AscendConfig 的嵌套子配置输入，正确层级与校验规则是配置生效的前提
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 它管什么专家怎么分组搜索
  为什么存在: 副本数搜索完整走法与手算例子
  开了的代价: 段数增减的代价与零冗余边界
  段数增减的代价与放到-glm-双机: 段数增减的代价与零冗余边界
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L222'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L222-L254'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L437-L533'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L534-L641'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1154-L1189'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/eplb.py#L37-L60'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L437-L456'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它管什么，专家怎么分组搜索？

`replica_search_num_stages` 是 [stair_config](stair-config-cca9e594a052.md) 下的整数参数，控制 **STAIR**（[Model Runner V2（MRv2）](../concepts/model-runner-v2.md) 默认的动态 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 规划算法）在规划「每个专家该放几份副本」这一分阶段树搜索时的**阶段（分组）数量**。注意它分组的对象是按风险降序排列的专家，而不是把模型层或流水线切段。

专家先按风险降序排列（风险相同时按专家编号升序破平局，保证确定性顺序），再切成 $\min(\text{replica\_search\_num\_stages},\ \text{专家数})$ 个尽量等大的组（除不尽时前面的组多 1 个）。前面每一组各做一次预算分支选择，最后一组直接用贪心规则补齐剩余额外副本位。

默认值为 `4`（前 3 组各展开选择一次，第 4 组贪心补齐），合法范围 `1–8`。常规场景保持默认 `4` 即可；设为 `1` 时直接进入最后一组，跳过前置分段展开，搜索目标退化为纯贪心方案（从现状朝该目标增量挪动途中的中间步仍保留为候选）。若未配置额外冗余专家（`num_redundant_experts = 0`，冗余副本机制见 [EPLB 副本一节](../concepts/eplb.md#最热的专家怎么办多放一份副本)），改本参数不会产生任何新副本数。副本数搜索的完整六步统一以本页下一节为唯一完整说明，[replica_search_radius](replica-search-radius-cd3118b5aae5.md) 与 [replica_search_beam_size](replica-search-beam-size-6556d1650a62.md) 均回链此处（启用前提见 [stair_config](stair-config-cca9e594a052.md)）。

## 事实表

调整 `replica_search_num_stages` 前，先核对阶段切分、零冗余前提以及与半径、束宽的三键分工：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]["replica_search_num_stages"]`（`int = 4`） | 前 3 组逐段展开预算，第 4 组直接贪心补齐 |
| 合法取值 | 整数 `1–8`（拒绝布尔值，越界抛 `ValueError`） | 配置值大于专家数时自动按 `min(本值, 专家数)` 截断，不报错也不建空组 |
| 槽位前提 | 要求 `专家数 ≤ 总位置数 ≤ 专家数 × 设备数` 且 `总位置数 % 设备数 == 0` | 零冗余（`总位置数 == 专家数`）时无额外副本位可分，段数写多少都只产出每专家 1 份 |
| 设为 `1` 的效果 | 跳过前置分支展开，只产出纯贪心这一个目标 | [replica_search_radius](replica-search-radius-cd3118b5aae5.md) 不再起作用，束宽仅剩截断增量候选的作用 |
| 与另两键的分工 | 本键定「做几次阶段选择」，半径定「每次试几个预算取值」，束宽定「每次留几个往下走」 | 三者共同决定每层每轮 CPU 副本数搜索的展开规模 |

## 副本数搜索完整走法与手算例子

STAIR 先定「每个专家放几份副本」，再定「每份副本摆到哪张卡」。前一步最快的办法是**贪心**：每专家先占 1 份，再把额外副本位逐个发给 `风险 ÷ 已有份数` 最大的专家（单专家份数不超过卡数）。但贪心粗分数看不见卡位容量限制、同卡专家协方差以及搬运上限，只拿纯贪心单一目标去摆，一旦遇到卡位与搬运约束就会错失「份数微调后摆出来更均衡」的方案。

```wiki-diagram
file: param-stair-replica-search-tree
```

因此 STAIR 通过 `replica_candidates` 与 `incremental_replica_candidates` 在贪心附近系统探索备选，六步走法如下：

1. **起点**：每个专家先占 `1` 份，剩余 `总位置数 - 专家数` 为待分配的额外副本位。
2. **风险分组**：按风险降序、同分按专家编号升序排好专家，切成 `min(replica_search_num_stages, 专家数)` 组。
3. **逐组展开**：对前面每一组的每个输入状态，**先做 `1` 次贪心分配**把全部待分位置分完以求出该组中心预算，随后向左右各试至多 [replica_search_radius](replica-search-radius-cd3118b5aae5.md) 个合法预算。**对每个合法预算再做 `2` 次贪心分配**（先在本组内分配该预算，再临时补齐后续各组以按「补齐后单份最大风险」打分）；筛选时按已固定的部分份数去重并截断到 [replica_search_beam_size](replica-search-beam-size-6556d1650a62.md) 个状态（不足束宽时全留，临时补齐结果不会提前固化）。
4. **收尾**：最后一组用贪心补齐，去重排序后得到至多「束宽」个目标副本份数。
5. **从现状增量挪动**：从当前份数朝每个目标一步一步挪（每步一个专家加 1 份、另一个减 1 份，步数受 [rank_transfer_limit](rank-transfer-limit-99529b37d91d.md) 约束），途中每一步均记入候选池；按粗分数排序截断至束宽，并强制保证「份数不变」留在候选中。
6. **交付带约束摆放**：每个候选各跑一次带约束 **LPT**（最长任务优先，按风险从重到轻优先摆进最轻卡）摆放，计算真实预测峰均比并按父页把关规则选优。

**手算示意（教学假设，非实测）**：6 个专家、4 张卡、每卡 2 槽（共 8 槽、2 个额外副本位）；风险 `E0=10, E1=8, E2=4, E3=3, E4=2, E5=1`；设 `2` 段、半径 `1`、束宽默认：

- **分组**：前组 `E0–E2`，后组 `E3–E5`。
- **前组展开**：贪心先把 2 个额外位分给 `E0`（`10÷1`→2 份每份 `5`）和 `E1`（`8÷1`→2 份每份 `4`），中心预算为 `2`。半径 `1` 本应试 `1, 2, 3`，因总额外位仅 `2`，`3` 被合法区间裁掉。取 `2` 时 `E0, E1` 各 2 份，补齐后最大单份风险 `5`；取 `1` 时前组只给 `E0` 加 1 份，余 1 个由后组贪心给 `E3`，补齐后最大单份风险为 `E1` 的 `8÷1=8`。
- **收尾目标**：产出两个目标——`[2,2,1,1,1,1]`（粗分 `5`，纯贪心）与 `[2,1,1,2,1,1]`（粗分 `8`）。后者粗分较差仍被保留，以便在第 6 步真实摆放时应对卡位、协方差与搬运限额。段数越多，前置高风险组与后续组之间的预算组合越细；段数为 `1` 时跳过第 3 步，仅剩纯贪心目标。

## 段数增减的代价与零冗余边界

以下方向分析基于源码展开次数上界推导，尚缺相同负载下不同阶段数的设备实测对照。

- **段数越多，CPU 预算展开上界越高**：每多一段就多一轮第 3 步展开——每轮每个输入状态先算 `1` 次中心预算，再对至多 `2 × 半径 + 1` 个合法预算各做 `2` 次贪心分配。默认值（阶段 `4`、半径 `8`、束宽 `64`）下三次预算展开上界合计 `1,394` 次（完整推导见 [stair_config](stair-config-cca9e594a052.md#搜索开销通信器回退收紧与零冗余边界)）。因第一段仅从 `1` 个初始状态起步，阶段数从 `1` 增到 `2` 时增量最小，到第 `3` 段起输入状态数**才可能触及**默认束宽 `64` 的上界（若预算被合法区间裁剪或状态去重合并，实际状态数会小于上界）。
- **段数越少，备选越窄**：设为 `1` 时搜索目标只剩纯贪心方案（及从现状挪向它的中间步），一旦纯贪心份数在真实摆放约束下受阻，没有其他目标份数可试。
- **段数大于专家数**：自动按 `min(replica_search_num_stages, 专家数)` 截断，既不报错，也不建空组或多算。
- **零冗余槽位边界**：没有额外副本槽位（`num_redundant_experts = 0`）时，每段待分预算恒为 `0`，改阶段数不会产生新副本数（启用副本搜索须先配置冗余副本位并满足 `(逻辑专家数 + 冗余数)` 整除 EP 大小，见 [EPLB 副本一节](../concepts/eplb.md#最热的专家怎么办多放一份副本)）。

## 对照源码

- **字段、分组与展开实现（`v0.30.0` 基线）**：`StairConfig.replica_search_num_stages` 声明与 `1..8` 校验见 `ascend_config.py#L222-L254` [C1][C2]；MRv2 控制器接入见 `worker/v2/eplb.py#L37-L60` [C6]；`_allocate_extra_replicas`、`_expand_replica_search_stage`、`replica_candidates` 与 `incremental_replica_candidates` 见 `stair.py#L437-L641` [C3][C4][!]，`plan_layer` 槽位校验与候选循环见 `stair.py#L1154-L1189` [C5]。
- **推导与推断边界**：设 `1` 退化为纯贪心、第一段增量最小、6 专家手算示意与零冗余退化均为源码推导 [D]；贪心粗分数可能错过摆放更优方案为算法动机推断 [I]。
- **官方文档**：`v0.30.0` 官方文档 `expert_parallelism_load_balancer.md#L437-L456` 记录默认 `4` 与范围 `1–8` [S7]。
- **待核**：本工作区无 NPU 实机环境，尚无不同 `replica_search_num_stages` 下的规划耗时与峰均比改善实测对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `StairConfig.replica_search_num_stages` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文与四版本演进对照。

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
| 标识 | `additional_config["eplb_config"]["stair_config"]["replica_search_num_stages"]` |
| 所属类 | `StairConfig` |
| 类型 | `int` |
| 默认表达式 | `4` |
| 定义 | `vllm_ascend/ascend_config.py:222` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if not 1 <= self.replica_search_num_stages <= 8:
    raise ValueError('stair_config.replica_search_num_stages must be between 1 and 8')
````
