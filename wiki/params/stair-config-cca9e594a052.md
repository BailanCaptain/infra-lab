---
id: stair-config-cca9e594a052
title: stair_config
type: param
origin: seed
evidence: C
summary: >-
  additional_config.eplb_config 下给 Model Runner V2 动态 EPLB 算法 STAIR（StairEplbPolicy）调参的嵌套字典，十个数值键分管负载窗口压缩、双门滞回重排、风险分位数、副本数搜索、搬运限流与有界回溯。默认参数适用于常规负载，未显式指定通信器而回退 torch_gloo 时会自动收紧未填写的搬运上限。
aliases:
  - STAIR
  - StairConfig
  - StairEplbPolicy
  - eplb_config.stair_config
  - STAIR 配置
  - STAIR EPLB policy config
relations:
  - to: eplb
    kind: builds-on
    note: STAIR 是 EPLB 规划器的一种算法；峰均比、冗余副本、搬专家的代价都在那一页讲，本页只讲 STAIR 多出来的旋钮
  - to: ascend-config-system
    kind: builds-on
    note: >-
      这个键是 additional_config.eplb_config 里的嵌套字典；逐键校验与 extra="forbid" 未知键处理机制在那一页
  - to: model-runner-v2
    kind: builds-on
    note: STAIR 仅在 Model Runner V2 的 AscendEPLBController 动态模式下接入并默认启用，MRv1 旧规划器拒绝 stair_config
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 它管什么十个旋钮如何配合
  为什么存在: 一轮规划怎么走与-mrv1--mrv2-边界
  开了的代价: 搜索开销、通信器回退收紧与零冗余边界
  代价通信器回退陷阱与放到-glm-双机: 搜索开销、通信器回退收紧与零冗余边界
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L298'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L185-L261'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L276-L326'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L690-L696'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L961-L1017'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/eplb.py#L37-L60'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_eplb.py#L152-L240'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_eplb.py#L283-L315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L398-L435'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L485-L515'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1129-L1218'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L437-L468'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它管什么，十个旋钮如何配合？

**启用 Model Runner V2（MRv2，vLLM 新一代执行器）动态 [EPLB（专家并行负载均衡）](../concepts/eplb.md#怎么算数配对比峰均换位置) 时，默认参数已经够用；只有在线上观测到重排过频、跨机权重搬运挤占带宽或 CPU 规划耗时偏高时，才在 `stair_config` 里挑对应的子键单独微调。**

在 MoE（混合专家）分布式推理中，热门专家所在的卡容易排长队，冷门卡却在空等。**STAIR（`StairEplbPolicy`）** 是昇腾在 [MRv2](../concepts/model-runner-v2.md) 上默认启用的动态 EPLB 规划算法，对应不可变配置对象 `additional_config["eplb_config"]["stair_config"]`（`StairConfig`，`frozen=True`），在常规重排之上增加了三道机制：

1. **波动留余量**：按「均值 + $z \times$ 标准差（计入同卡专家协方差）」给专家与单卡打风险分；
2. **双门滞回防抖**：过滤轻微负载抖动，只让明显变不均的层进入本轮规划；
3. **搬运限流与有界回溯**：按单卡与跨节点分别封顶搬运量，并在撞墙时执行有限次回溯改选。

以下以 `Qwen/Qwen3-30B-A3B` 展示 `v0.30.0` 下的按需覆写形式（`v0.30.0` 启用 MRv2 EPLB 须导出 `VLLM_USE_V2_MODEL_RUNNER=1`；示例中的 `num_redundant_experts: 4` 适用于 Atlas A3 / Ascend 950，**Atlas A2 须改为 `0`**；本工作区无 NPU 实机执行验证）：

```bash
VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --enable-eplb \
  --eplb-config '{"num_redundant_experts": 4}' \
  --additional-config '{"eplb_config": {"stair_config": {"relative_balance_threshold": 0.93, "cross_node_transfer_limit": 0}}}'
```

## 事实表

启用或排障 `stair_config` 前，先核对整体生效门槛、校验规则与自动回退行为：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]`（`StairConfig`） | 省略时 10 个子键全取默认值；只传部分子键时其余子键自动补默认 |
| 生效前提 | [MRv2](../concepts/model-runner-v2.md) + `--enable-eplb` + `policy="stair"`（默认已是 `stair`） | `v0.30.0` 在 MRv1 下传入 `stair_config` 直接抛 `ValueError`；显式选 `policy="default"` 或在 `v0.34.0+` 选 `mode="static"` 时不实例化 STAIR |
| 类型与越界校验 | 10 个数值键均严禁布尔值，越界立即抛 `ValueError` | 传 `true`/`false` 报 `STAIR numeric fields must not be booleans`；`v0.30.0` 拼错子键直接报错，`v0.32.0rc+` 对未知子键告警过滤 |
| Gloo 通信回退收紧 | 未在上游 `--eplb-config` 中显式指定 `communicator` 且 **HIXL**（昇腾高速单边内存直传引擎）全组共识失败、退回 CPU `torch_gloo` 通信时触发 | 系统仅将**未显式配置**的 `rank_transfer_limit` 与 `cross_node_transfer_limit` 从 `-1` 自动收紧为每层每轮每卡/每节点单向至多搬 `1` 个专家 |
| 两道独立互斥校验 | ① 平台层按 `--enable-eplb` 禁配权重 offload/prefetch 与弹性 EP（并强制异步）；② `v0.30.0` / `v0.32.0rc` 的 `enable_force_eplb` 硬互斥只查旧 `dynamic_eplb` [v0.34+ 已移除] | MRv2 开 `--enable-eplb` 不会触发 [`enable_force_eplb`](enable-force-eplb-b7ec3661121f.md) 启动报错，但强制路由会篡改输出，测真实 EPLB 时必须手动关闭它 |

## 十个子键分工与范围一览

十个子键的分工、声明默认值与合法取值范围一览如下：

| 子键 | 所属步骤 | 声明默认 | 合法范围 | 一句话作用 |
| --- | --- | --- | --- | --- |
| [`load_window_bins`](load-window-bins-cc21068b082d.md) | ① 压缩负载窗口 | `64` | `2`–`256` | 按时间顺序将窗口步数压成至多这么多段 |
| [`relative_balance_threshold`](relative-balance-threshold-bcbc40e7dc87.md) | ② 滞回重排门槛 | `0.95` | `(0, 1]` | 当前平衡度 ÷ 上次提交预测平衡度 `≤` 本值时放行进入规划 |
| [`absolute_balance_threshold`](absolute-balance-threshold-71578a0c428d.md) | ② 滞回重排门槛 | `0.90` | `(0, 1]` | 当前平衡度 `≤` 本值时放行进入规划（与相对门槛为「或」） |
| [`load_risk_quantile`](load-risk-quantile-d89a080ba048.md) | ③ 风险估计 | `0.75` | `(0.5, 1)` | 单侧标准正态分位数换算 `z`（默认约 `0.674`） |
| [`replica_search_num_stages`](replica-search-num-stages-e4b10925ff97.md) | ③ 副本数搜索 | `4` | `1`–`8` | 按风险排序的专家分阶段组数 |
| [`replica_search_radius`](replica-search-radius-cd3118b5aae5.md) | ③ 副本数搜索 | `8` | `0`–`32` | 每段以贪心预算为中心的左右试探半径 |
| [`replica_search_beam_size`](replica-search-beam-size-6556d1650a62.md) | ③ 副本数搜索 | `64` | `1`–`128` | 每段与最终进入摆放保留的候选上限 |
| [`rank_transfer_limit`](rank-transfer-limit-99529b37d91d.md) | ④ 约束摆放 | `-1`（不限） | `-1` 或 `≥ 1` | 单层单轮每卡换入与发出上限，并截断副本调整步数 |
| [`cross_node_transfer_limit`](cross-node-transfer-limit-06ee92260b7a.md) | ④ 约束摆放 | `-1`（不限） | `≥ -1`（`0` 禁跨机） | 单层单轮每节点跨机发出与接收上限 |
| [`placement_search_backtrack_limit`](placement-search-backtrack-limit-82b03cef98b0.md) | ④ 约束摆放 | `32` | `0`–`64` | 单个候选带约束 LPT 摆放允许的替代可行分支次数 |

## 一轮规划怎么走，与 MRV1 / MRV2 边界

在 `v0.30.0` 下开启 MRv2 与 `--enable-eplb` 后，`patch_eplb.py` 已把上游默认策略改为 `stair`（显式设 `policy="default"` 则不消费 `stair_config`）。运行期由 `AscendEPLBController` 按设定步长采集负载并调用 `StairEplbPolicy`，每轮严格区分**允许进入规划**、**候选胜出**与**实际搬运**三个事件：

```wiki-diagram
file: param-stair-config-pipeline
```

1. **压缩负载窗口**：按时间顺序把上游累积的逐步负载并成至多 `load_window_bins` 个时间分段（bin），每段保留段均值与样本步数，后续统计全部在分段上完成。
2. **双门滞回放行规划**：平衡度定义为 `1 ÷ 平均峰均比`（`1` 最佳）。先跳过全零窗口层；从未提交过新摆法的非零层直接放行；已提交过的层满足 `当前平衡度 ÷ 上次提交预测平衡度 <= relative_balance_threshold` **或** `当前平衡度 <= absolute_balance_threshold`（两道门均含等号）时**放行进入本轮规划**，并按当前平均峰均比降序排队。
3. **风险打分与分阶段副本数搜索**：按 `均值 + z × 标准差` 计算每个专家风险。随后把按风险降序排列的专家分成 `min(replica_search_num_stages, 专家数)` 组（不建空组），逐段在中心贪心预算 `± replica_search_radius` 内展开并按 `replica_search_beam_size` 截断，生成副本份数候选。
4. **带约束 LPT 摆放、候选胜出与实际搬运裁决**：对每个候选按风险从高到低跑 **LPT**（最长任务优先，每次放入放后风险最低的合法卡，含同卡协方差），遵守每卡与跨机限额并允许有界回溯。**候选过关条件仅要求预测平均峰均比与加权 p95 峰均比（升序按样本步数累计至 95% 位置的分段峰均比）均不退化（`<=` 现状，不要求严格改善）**；过关者取平均峰均比最小（容差内依次按跨节点迁移数、同节点远端迁移数、目标专家编号、来源 rank、来源槽位破平局）选出**胜出方案**；仅当胜出方案的物理专家排布不同于现状时，才触发**实际权重搬运**。

用一个 **2 节点 × 2 卡（共 4 卡）、每卡 2 槽（共 8 槽）、6 个逻辑专家 `E0..E5`（额外副本槽 $8 - 6 = 2$）** 的单层示意算例串联四步（设默认门槛，有效搬运限额均为 `1`）：

| 规划阶段 | 关键参数与输入（示意） | 实际计算与输出 |
| --- | --- | --- |
| ① 压缩负载窗口 | 窗口累计 `128` 步，`load_window_bins = 64` | 每连续 2 步合并为 1 段，压成 `64` 段（每段记均值与样本数 `2`） |
| ② 滞回门槛筛选 | 上次预测峰均比 `1.10`（平衡度 $1/1.10 \approx 0.909$），当前 `1.25`（平衡度 `0.800`） | 相对比值 $0.800 / 0.909 = 0.880 \le 0.95$，绝对值 $0.800 \le 0.90$，**放行进入规划** |
| ③ 风险与副本搜索 | `load_risk_quantile = 0.75`（$z \approx 0.674$），`rank_transfer_limit = 1` | 按 $\mu + 0.674\,\sigma$ 排序搜索副本数；增量挪动步数截断为 $\min(8 - 6,\ 4 \times 1) = 2$ 步 |
| ④ 约束 LPT 与裁决 | 每卡限 `1` 进/`1` 出、每节点限 `1` 跨机进/出，回溯上限 `32` | 逐份放完 8 份副本；预测平均与加权 p95 峰均比均不劣于现状（`<=`）即可参选，胜出摆法异于现状才实际搬运 |

**MRv1 与 MRv2 校验边界**：「含协方差的风险估计」与「双门滞回」是 STAIR 的内置行为，无关闭开关。在 `v0.30.0` 下，MRv1 旧规划器的 8 个配置键（`dynamic_eplb`、`expert_map_path`、`expert_heat_collection_interval`、`algorithm_execution_interval`、`expert_map_record_path`、`num_redundant_experts`、`eplb_policy_type`、`eplb_heat_collection_stage`——均已 **[v0.34+ 已移除]**）只属于 MRv1；MRv1 下写入 `stair_config` 或 `load_collection_phase` 会直接抛 `ValueError`，MRv2 下写入旧键同样会被拒绝（`v0.32.0rc+` 对未知键改为告警过滤，`v0.34.0+` 彻底移除 MRv1 与上述 8 键并新增 `mode` 与 `expert_placement_path`，详见文末四版本演进对照）。

## 搜索开销、通信器回退收紧与零冗余边界

- **副本数搜索的预算展开上界与贪心次数**：副本数搜索只对前 `num_stages - 1` 组展开，每阶段保留至多 `beam_size` 个状态。在默认值（阶段 `4`、半径 `8`、束宽 `64`）下，三个展开阶段的输入状态数上界依次为 `1`、`17`、`64`（共至多 `82` 个输入状态）：每个输入状态先做 **1 次贪心分配**求出该组中心预算，再对合法区间内的至多 `2 × 8 + 1 = 17` 个预算逐一展开（每次展开做 **2 次贪心分配**）。因此 `17 + 289 + 1,088 = 1,394` 是**预算展开次数的配置上界**（越界预算会被合法区间裁掉）；搜完再从现状朝目标逐份挪动，送入至多 `64` 次带约束 LPT 摆放（详见 [replica_search_num_stages](replica-search-num-stages-e4b10925ff97.md)、[replica_search_radius](replica-search-radius-cd3118b5aae5.md)、[replica_search_beam_size](replica-search-beam-size-6556d1650a62.md)）。
- **Gloo 自动回退仅收紧未显式填写的搬运限额**：`rank_transfer_limit` 与 `cross_node_transfer_limit` 的声明默认均为 `-1`（不封顶）。当用户**未在上游 `--eplb-config`（并非 `--additional-config` 里的 `eplb_config`）中显式填写 `communicator`** 时，Worker 启动期会检查全组 HIXL 可用性与绑定一致性；一旦回退到 CPU `torch_gloo`，系统只会把**用户未显式配置**的限额从 `-1` 收紧为 `1`，用户手写的值（如 `cross_node_transfer_limit=0` 或 `-1`）原样保留。若在上游 `--eplb-config` 显式指定了 `communicator`，则跳过整条自动回退收紧逻辑（见上图 B 区，细则见 [每卡限制](rank-transfer-limit-99529b37d91d.md) 与 [跨机限制](cross-node-transfer-limit-06ee92260b7a.md)）。
- **零冗余槽位边界**：当 `num_redundant_experts = 0`（总物理槽位等于逻辑专家数，如 `Qwen3-30B-A3B` 128 个专家不配额外槽位）时，副本份数没有搜索余地，STAIR 只能在现有专家之间调换物理卡位；给定限额下的每卡与跨节点搬运上界分别见 [`rank_transfer_limit`](rank-transfer-limit-99529b37d91d.md) 与 [`cross_node_transfer_limit`](cross-node-transfer-limit-06ee92260b7a.md)（历史双机 GLM 拓扑的并行通信边界另见 [GLM 并行与通信分册](../concepts/glm-5-3-flash-parallel-comm.md)）。

## 对照源码

- **字段、校验与策略接入（`v0.30.0` 基线）**：`EplbConfig.stair_config` 与 `StairConfig` 定义及校验见 `ascend_config.py#L298`、`#L185-L261`、`#L276-L326` [C1][C2][C3]；平台层 MRv1/MRv2 分流、互斥校验与异步强制见 `platform.py#L961-L1017` [C5]；`enable_force_eplb` 与旧 `dynamic_eplb` 的互斥检查见 `ascend_config.py#L690-L696` [C4][!]；MRv2 控制器与默认 `stair` 策略及 Gloo 自动收紧见 `worker/v2/eplb.py#L37-L60` [C6] 和 `patch_eplb.py#L152-L240`、`#L283-L315` [C7][C8][!]。
- **核心算法核对**：双门含等号滞回放行见 `stair.py#L398-L435` [C9]，每输入状态先做一次贪心求中心预算再按合法区间展开见 `stair.py#L485-L515` [C10]，`plan_layer` 要求平均与加权 p95 峰均比均不退化（`<=`）并在异于现状时返回新方案见 `stair.py#L1129-L1218` [C11]。默认值下 `17 + 289 + 1,088 = 1,394` 次展开上界与零冗余仅换位均为静态推导 [D]；滞回防抖动机来自搬运代价推理 [I]。
- **官方文档**：`v0.30.0` 官方文档 `expert_parallelism_load_balancer.md#L437-L468` 列出十个 STAIR 子键默认值、合法范围与 `Qwen3-30B-A3B` 示例 [S12]。
- **待核**：本工作区无 NPU 实机环境，尚无不同 STAIR 参数组合下的端到端时延、吞吐与搬运开销实测对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `EplbConfig.stair_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文与四版本演进对照。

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
| 标识 | `additional_config["eplb_config"]["stair_config"]` |
| 所属类 | `EplbConfig` |
| 类型 | `StairConfig` |
| 默认表达式 | `dataclasses.field(default_factory=StairConfig)` |
| 定义 | `vllm_ascend/ascend_config.py:298` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：
