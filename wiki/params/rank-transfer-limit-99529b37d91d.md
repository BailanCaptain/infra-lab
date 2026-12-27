---
id: rank-transfer-limit-99529b37d91d
title: rank_transfer_limit
type: param
origin: seed
evidence: C
summary: >-
  STAIR 单层一轮规划里每张卡换入专家与充当搬运来源的次数上限（两方向分别计数），同时截断一轮副本数调整步数。声明默认 -1（不限），合法值为 -1 或正整数；未显式指定通信器而自动回退 torch_gloo 时，未显式填写的限额会自动收紧为 1。
aliases:
  - stair_config.rank_transfer_limit
  - 每卡专家搬运上限
  - 单卡专家搬运上限
  - STAIR rank transfer limit
relations:
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 这是 stair_config 的一个子键；STAIR 一轮规划的四步、配置前提与 Gloo 回退收紧都在父参数页
  - to: eplb
    kind: builds-on
    note: 「搬一个专家」在 EPLB 里意味着什么、要付什么代价，在 EPLB 页
  - to: ascend-config-system
    kind: builds-on
    note: 该参数嵌套在 AscendConfig 的 EPLB 子配置中，依赖分层解析与校验机制
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 它管什么声明默认与-gloo-回退收紧的区别
  为什么存在: 为什么按卡双向限额并截断副本调整步数
  开了的代价: 调大调紧与协同约束边界
  调大调紧的代价与放到-glm-双机: 每张卡只换一个专家时一轮能搬多少
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L220'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L220-L250'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L600-L641'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L739-L842'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1055-L1114'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1154-L1189'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_eplb.py#L152-L240'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L437-L465'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它管什么，声明默认与 Gloo 回退收紧的区别？

**`rank_transfer_limit` 限制每张卡（每个分布式执行 rank）每层一轮最多换进几份专家权重、以及作为来源往外发出几份专家权重（两个方向分别计数，原地保留的专家计 `0` 次）。**

它是 [stair_config](stair-config-cca9e594a052.md) 下的整数限流参数（服务于 [Model Runner V2（MRv2）](../concepts/model-runner-v2.md) 的动态 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 算法 STAIR）。同时，它还前置截断单轮副本份数的增量调整步数：从当前副本份数朝目标逐份增减的步数上限为 $\min(\text{总槽位数} - \text{逻辑专家数},\ \text{卡数} \times \text{rank\_transfer\_limit})$；取 `-1` 时仅受总额外副本槽位数（$\text{总槽位数} - \text{逻辑专家数}$）封顶。

**运行有效值必须同时核对「声明默认」与「实际通信器」**：

| 通信器与配置情形 | `rank_transfer_limit` 有效值 | 说明 |
| --- | --- | --- |
| 显式指定上游 `--eplb-config` 中的 `communicator`（并非 `--additional-config.eplb_config` 下），或 **HIXL**（昇腾高速单边内存直传引擎）全组共识成功 | 声明默认 `-1`（不限），或保留用户配置值 | 显式指定上游 `--eplb-config.communicator` 时会跳过自动探查与收紧路径 |
| 未指定 `communicator` 且回退 CPU `torch_gloo` 通信后端 | **未显式填写项自动收紧为 `1`** | 全组任一 rank 的 HIXL 不可用或绑定类型不一致时触发回退；用户显式写出的值（如 `-1` 或正整数）原样保留 |

## 事实表

调整 `rank_transfer_limit` 前，先核对合法取值（注意 `0` 非法）以及它在摆放与副本步数两处的双重约束：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]["rank_transfer_limit"]`（`int = -1`） | 声明默认不封顶；未指定通信器而自动回退 `torch_gloo` 时，未显式配置项会自动收紧为 `1` |
| 合法取值 | `-1` 或正整数 `≥ 1`（拒绝布尔值，越界抛 `ValueError`） | **`0` 非法**（与允许 `0` 禁跨机的 [cross_node_transfer_limit](cross-node-transfer-limit-06ee92260b7a.md) 不同）；想限制最小搬运只能填 `1` |
| 约束① 摆放与来源 | 单层一轮规划里每张卡换入次数 ≤ 本值，且作为搬运来源发出次数 ≤ 本值 | 换入与发出两方向独立计数；留在原卡的专家计 `0` 次、不占额度 |
| 约束② 副本挪动步数 | 有限正值时截断为 `min(额外副本槽位数, 卡数 × 本值)`；`-1` 时仅受额外副本槽位数限制 | 16 卡、额外槽位充足且有效限额为 `1` 时，单层一轮最多调整 16 步副本份数 |
| 触碰上限的结果 | 限额内摆不出合法方案的候选被放弃，全层无更优可行候选时本轮保持原样 | 属于正常规划流控，不会抛错中断推理 |
| 大数值边界 | 正整数不小于每卡槽位数 $S$ 时：零冗余下收发两侧均等效于 `-1`；有冗余副本扩增时仅换入（接收）侧等效于 `-1` | 单卡单轮换入数不可能超过 $S$；零冗余时每专家唯一去向故单源卡最多发出 $S$ 份，而开启冗余副本扩增时单源卡可向多张目标卡扇出拷贝超过 $S$ 份，发出侧仍受本值约束 |

## 为什么按卡双向限额，并截断副本调整步数？

EPLB 每轮「数、算、搬」的最后一步是在卡间拷贝专家权重（流程见 [EPLB 一轮循环](../concepts/eplb.md#一轮循环怎么走数算搬)）。STAIR 把单卡搬运量直接编进规划约束：摆放某份副本时，目标卡必须同时满足三条件——仍有空槽、目标摆放中尚未放入同一专家，且该卡原已持有该专家或换入次数未达 `rank_transfer_limit`。随后匹配权重来源时，同样要求每张来源卡发出次数不超过 `rank_transfer_limit`。即便接收额度未满，也不能向已满卡继续摆放或同卡放同一专家的两份副本。

按**单卡**双向封顶而非只限全局总数，是因为权重拷贝的显存读写和通信压力直接落在发出卡与接收卡上：同样总量的搬运，集中砸在一两张卡上对单卡推理延迟的扰动远大于分散到全部卡上。

第二处作用则是前置裁剪：单轮每卡换入数受限时，副本份数一次改得离现状太远往往无法在限额内摆出，因此在增量候选生成阶段便按 `卡数 × 本值` 封顶挪动步数。需要注意，一次副本数调整步并不直接等同于一次最终权重搬运——具体由哪张卡拷贝哪份权重，仍要等候选完成 **LPT**（最长任务优先，按风险从重到轻优先摆进最轻卡）摆放与来源匹配后才能确定。

```wiki-diagram
file: param-stair-transfer-limits
```

拿两组小数字核对这两处作用（**示意**，按 `stair.py` 规则计算）：

- **作用① 双向独立计数（4 卡、每卡 3 槽，`rank_transfer_limit = 1`）**：设 `R0` 原持 `[E0, E1, E2]`，新摆法改为 `[E0, E1, E5]`，同时 `R2` 从 `R0` 拷走 `E2`。对 `R0` 而言：`E0, E1` 原地保留计 `0` 次，新换入 `E5` 占换入额度 `1 <= 1`，对外发出 `E2` 占发出额度 `1 <= 1`，两方向独立记账合法。若 `R3` 同轮还想从 `R0` 拷走 `E1`，`R0` 发出涨到 `2 > 1` 即被拒，须改选其他源卡或回溯。
- **作用② 截断副本挪动步数（8 卡、每卡 4 槽共 32 槽、20 个逻辑专家，额外副本槽 $32 - 20 = 12$）**：有效限额为 `1` 时，挪动步数截断为 $\min(12,\ 8 \times 1) = 8$ 步；调高至 `2` 时，$\min(12,\ 8 \times 2) = 12$ 步，仅受 `12` 个额外副本槽封顶。

## 调大调紧与协同约束边界

以下分析基于源码控制流与参数约束，尚缺相同负载下不同取值的设备实测对照。

- **调大（或写 `-1`）**：单轮允许替换的专家增多，可在更少轮次内逼近目标摆法，同时单轮跨卡拷贝的带宽占用与等待时间上升（详见 [EPLB 代价一节](../concepts/eplb.md#代价多占的显存搬运和等待)）。
- **有效限额为 `1` 时**：每卡每层一轮至多换入和发出各 `1` 份，跨度较大的重排需分多轮完成。限额内摆不出合法方案且回溯耗尽的候选会被丢弃，全层无更优可行候选时返回 `None` 保持原状（注意有效值需同时核对显式配置与是否自动回退 `torch_gloo`）。
- **与跨机限额、回溯预算及副本搜索的协同**：
  - **跨机限额双约束**：[cross_node_transfer_limit](cross-node-transfer-limit-06ee92260b7a.md) 按节点计跨机收发，本键按卡计换入发出，候选必须**同时满足两套账本**。
  - **回溯终止三条件**：限额越紧越容易在摆放中途撞墙；[placement_search_backtrack_limit](placement-search-backtrack-limit-82b03cef98b0.md) 扣的是接受替代可行分支的次数——预算刚好归零时仍可走完当前路径，只有「来源可行 + 该步已有可行分支 + 预算已满」同时成立才放弃该候选。
  - **副本调整步数截断**：目标副本数搜索本身由另三个键控制，但本键截断从现状朝目标挪动的步数（搜索成本见 [stair_config](stair-config-cca9e594a052.md#搜索开销通信器回退收紧与零冗余边界)）。

## 每张卡只换一个专家时一轮能搬多少

以标准 MoE 模型 `Qwen3-30B-A3B`（每层 `128` 个路由专家）部署在 `16` 张卡（`EP16`，每卡 `8` 个槽位）的零冗余布局为例（大规模双机 16 卡拓扑见 [GLM 并行与通信分册](../concepts/glm-5-3-flash-parallel-comm.md)）：

- **有效限额为 `1` 时的搬运上界**：当显式设置 `rank_transfer_limit: 1` 或因回退 `torch_gloo` 自动收紧为 `1` 时（声明默认 `-1` 本身不提供此上界），每张卡每层一轮最多换进 `1` 个专家、对外也最多发出 `1` 个专家，全网单层一轮**最多发生 `16` 次专家搬运**（通用地，对 $N$ 卡部署即为最多 $N$ 次）。
- **零冗余与槽位饱和边界**：零冗余下额外副本槽位为 `0`，本键截断副本调整步数的第二处作用不触发，且每个逻辑专家在目标摆法中只有唯一去向——因此单卡单轮换入数和单源卡发出数均不超过每卡物理槽位数 $S$（本例 $S = 8$），零冗余下设 `≥ S` 在收、发两侧均与 `-1` 等效。只有当集群配置了冗余专家槽位（`num_redundant_experts > 0`）并发生多目标副本扇出拷贝时，单张源卡才可能一轮向外发出超过 $S$ 份权重，此时设 `≥ S` 才仅在接收侧等效于 `-1`、发出侧仍受本值约束。

## 对照源码

- **字段、校验与 Gloo 收紧（`v0.30.0` 基线）**：`StairConfig.rank_transfer_limit` 声明与 `-1` 或正整数校验见 `ascend_config.py#L220-L250` [C1][C2]；未指定 `communicator` 且 HIXL 共识失败回退 `torch_gloo` 时仅收紧未显式填写项见 `patch_eplb.py#L152-L240` [C7][!]。
- **双向额度与副本截断实现**：`incremental_replica_candidates` 见 `stair.py#L600-L641` [C3]，`_migration_sources` 双向卡与节点额度校验见 `stair.py#L739-L842` [C4]，`lpt_placement` 回溯耗尽三条件见 `stair.py#L1055-L1114` [C5]，`plan_layer` 中的 `max_replica_changes = min(extra_slots, num_ranks * rank_transfer_limit)` 与候选循环见 `stair.py#L1154-L1189` [C6]。
- **推导与推断边界**：16 卡显式设 `1` 单层最多搬 16 次、零冗余下本值 `≥ 每卡槽位数` 在收发两侧等效 `-1`（而含冗余副本扩增时仅在接收侧等效、发出侧仍受有限值约束）与零冗余不触发副本截断均为静态推导 [D]；按卡封顶减少单卡延迟扰动为工程推断 [I]。
- **官方文档**：`v0.30.0` 官方文档 `expert_parallelism_load_balancer.md#L437-L465` 记录默认 `-1`、范围 `-1` 或正整数及配置示例 [S8]。
- **待核**：本工作区无 NPU 实机环境，尚无不同 `rank_transfer_limit` 取值下的实际搬运耗时与收敛轮数对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `StairConfig.rank_transfer_limit` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文与四版本演进对照。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["eplb_config"]["stair_config"]["rank_transfer_limit"]` |
| 所属类 | `StairConfig` |
| 类型 | `int` |
| 默认表达式 | `-1` |
| 定义 | `vllm_ascend/ascend_config.py:220` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.rank_transfer_limit != -1 and self.rank_transfer_limit < 1:
    raise ValueError('stair_config.rank_transfer_limit must be -1 or positive')
````
