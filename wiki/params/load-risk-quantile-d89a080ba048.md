---
id: load-risk-quantile-d89a080ba048
title: load_risk_quantile
type: param
summary: >-
  STAIR 评估专家与卡负载风险时所用的单侧标准正态分位数：把负载记为均值 + z × 标准差（卡级风险计入同卡专家协方差），默认 0.75（z ≈ 0.674），合法范围 (0.5, 1)。只影响候选生成（副本数与摆放），不影响滞回门槛和最终优胜筛选。
aliases:
  - stair_config.load_risk_quantile
  - 负载风险分位数
  - STAIR load risk quantile
  - 专家负载协方差风险
origin: seed
evidence: C
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 它管什么分位数如何换算为风险分数
  为什么存在: 为什么算波动和协方差以及它用在哪里不用在哪里
  开了的代价: 调高调低与窗口分段的交互边界
  调高调低的边界与放到-glm-双机: 零冗余时风险分只改变专家位置
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L217'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L217-L244'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L310-L330'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L380-L396'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1145-L1189'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/eplb.py#L37-L60'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L437-L456'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
relations:
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 这是 stair_config 的风险估计子键；STAIR 四步规划流程与 MRv2 默认接入边界见父参数页
  - to: eplb
    kind: builds-on
    note: 按风险分数分配冗余副本并摆放专家用于降低 MoE 峰均比，EPLB 原理与副本机制见该页
  - to: load-window-bins-cc21068b082d
    kind: builds-on
    note: 风险分位数作用于压缩窗口估出的方差与协方差，其效果依赖窗口分段保留的负载波动
  - to: ascend-config-system
    kind: builds-on
    note: 该参数通过 additional_config 的 eplb_config.stair_config 层级配置，依赖 AscendConfig 按子配置层级解析
---
## 它管什么，分位数如何换算为风险分数？

**`load_risk_quantile` 控制 STAIR（昇腾默认动态专家负载均衡规划算法）在评估专家与单卡负载时给波动项加多大的权重：值越高，波动大、越容易在同一时段一起变热的专家，就越倾向多拿副本并被分开摆到不同卡上。**

它是 [stair_config](stair-config-cca9e594a052.md) 下的浮点参数（默认 `0.75`，合法开区间 `(0.5, 1)`），专用于 [Model Runner V2（MRv2）](../concepts/model-runner-v2.md) 的动态 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 规划评分，与模型解码采样分位数无关。常规负载保持默认 `0.75` 即可；仅在突发尖峰共热明显时适度上调（如 `0.85`–`0.90`）。

STAIR 不只看平均负载，而是把每个专家与每张卡的风险分数记为：

$$\text{risk} = \mu + z \cdot \sigma, \quad z = \Phi^{-1}(\text{load\_risk\_quantile})$$

其中 $\Phi^{-1}$ 为标准正态分布的反累积分布函数（`NormalDist().inv_cdf(load_risk_quantile)`）。默认 `0.75` 对应 `z ≈ 0.674`；常见取值对应 `0.75 → 0.674`、`0.90 → 1.282`、`0.95 → 1.645`、`0.99 → 2.326`。`z` 越大，规划器越把波动大的专家当成重负载优先照顾。

**正态假定与生效边界**：代码借用正态分位数换算权重系数 $z$，并不检验真实负载是否服从正态分布，因此默认 `0.75` 只是「均值加波动余量」的启发式评分，不保证实际负载有 75% 概率低于该分数。该键仅在 MRv2 动态 STAIR 模式下消费（启用前提见 [stair_config](stair-config-cca9e594a052.md)）。

## 事实表

调整 `load_risk_quantile` 前，先分清它在「生成候选」与「裁决优胜」两个阶段的作用边界：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]["load_risk_quantile"]`（`float = 0.75`） | 默认对应 $z \approx 0.674$；需启用 MRv2 动态 EPLB 且策略为 `stair` |
| 合法取值 | 有限浮点数且 `0.5 < 值 < 1`（两端均不含，拒绝布尔值） | 强制保证 $z > 0$，不能写 `0.5` 关闭波动项，只能用接近 `0.5` 的小数弱化波动权重 |
| 专家风险计算 | 从压缩窗口按步数加权求均值与样本方差，算 `均值 + z × 标准差` | 平均负载相同时，时间波动更大的专家风险分更高 |
| 生效位置① 副本份数 | 额外副本位按 `风险 ÷ 已有份数` 从高到低分配 | `z` 越大，波动大的专家越优先分到冗余副本 |
| 生效位置② 卡上摆放 | LPT 每次选「放入后卡风险最低」的合法卡，卡方差计入同卡专家两两协方差 | 正协方差（同卡共热）会推高卡方差，`z` 越大越倾向把一起变热的专家拆到不同卡 |
| 不生效位置 | 两道滞回重排门槛、候选去留与最终排名均按窗口内实际负载的峰均比计算 | `z` 只决定「提出哪些候选」，过高会导致候选的平均峰均比偏离最优而被最终裁决淘汰 |

## 为什么算波动和协方差，以及它用在哪里、不用在哪里？

若只按每个专家的平均负载来摆放，平均上看似均衡的摆法一旦把两个「成组变热」的专家（例如同一类请求进来时同时被高频路由）放在同一张卡上，平时均值看不出异常，一到并发高峰这张卡就会拉高整层峰均比（峰均比定义见 [EPLB 页](../concepts/eplb.md#怎么算数配对比峰均换位置)）。STAIR 把单专家波动和同卡专家两两**协方差**（衡量两个专家是否经常在同一时段一起变热的统计量）都写进风险公式，让一起变热的专家叠加出更大的卡级方差，从而推动 **LPT**（最长任务优先，按风险从重到轻优先摆进最轻卡）摆放把它们拆开。源码将「考虑协方差的风险估计」定义为策略固定行为、不可关闭，用户能调节的只有 `z` 的大小。

```wiki-diagram
file: param-load-risk-quantile-scope
```

**同均值拉分示意（教学假设，非设备测量）**：两个专家平均负载都是 `10`，标准差分别为 `0` 和 `4`。取默认 `0.75`（`z ≈ 0.674`）时，二者风险分数分别为 $10 + 0.674 \times 0 = 10$ 与 $10 + 0.674 \times 4 \approx 12.696$。均值相同的专家因波动不同在规划器眼中拉开差距；注意该分数仅用于规划排序，不代表多出来的实际计算量。源码注释未公开 `0.75` 默认值的具体标定场景。

**严格分清「候选生成」与「候选裁决」的分工**：

- **候选生成（受 `z` 驱动）**：副本数搜索与带约束 LPT 摆放使用 `z`，用来提出更抗抖动的摆法。
- **候选裁决（与 `z` 无关）**：该层是否进入规划（相对/绝对门槛）以及最终采纳哪个候选（平均峰均比与加权 p95 峰均比均不得差于现状，再按平均峰均比最小及迁移次数平局规则选优），全部依据压缩窗口里的实际负载。

## 调高调低与窗口分段的交互边界

以下方向分析来自配置规则与源码统计公式推导，尚无不同分位数下的均衡度或端到端时延实测对照：

- **调高（往 `1` 靠）**：`z` 增大后，波动大的专家更易多拿副本并被拆到不同卡。但最终优胜筛选仍要求预测平均峰均比与加权 p95 峰均比均不退化（`<=` 现状）并按平均峰均比排名；`z` 设得过高会使候选偏离均值均衡，容易被最终筛选淘汰而保持原位不动。
- **调低（往 `0.5` 靠）**：`z` 趋近 `0`，风险评分退化为近似只看平均负载，方差与协方差权重减弱，长尾尖峰主要依赖最终裁决里的「加权 p95 不退化」条件兜底。
- **固定的是搜索上界，可行候选与耗时仍会变化**：[replica_search_num_stages](replica-search-num-stages-e4b10925ff97.md) 等三个搜索参数固定的是分阶段组数、预算半径和束宽的**配置上界**；改变 `z` 会改变专家风险排序、中心贪心预算与摆放顺序，进而改变去重后的候选数、LPT 可行率、回溯次数以及实际 CPU 规划耗时。
- **受窗口分段影响的零方差与非单调边界**：
  - **零方差条件**：方差取自压缩分段后的加权协方差对角线。窗口仅有 `1` 个样本，或某专家在所有压缩分段里的段均值完全相等时，压缩后方差为 `0`，调高分位数不会改变该专家的评分。
  - **边界重切非单调**：修改 [load_window_bins](load-window-bins-cc21068b082d.md) 会重切分段边界，减少段数未必降低方差。以单专家八步负载 `0, 0, 0, 10, 0, 0, 0, 0` 手算对照（全窗均值均为 `1.25`）：

| 分段数 | 含峰值 `10` 所在段的切法 | 压缩后加权样本方差 | 结论 |
| --- | --- | --- | --- |
| `6` 段 | `10` 与前一个 `0` 合并，段均值 `5`（权重 `2`） | `≈ 5.357` | 峰被邻步摊低 |
| `5` 段 | `10` 单独成段，段均值 `10`（权重 `1`） | `12.5` | 段数更少，方差反而升高一倍以上 |

## 零冗余时风险分只改变专家位置

当部署未配置额外冗余专家槽位（`num_redundant_experts = 0`）时，风险分在「分副本」和「摆位置」两处的作用会一静一动。以标准 MoE 模型 `Qwen3-30B-A3B` 的 `EP4` 零冗余布局为例（每层 `128` 个路由专家、每卡固定 `32` 个物理槽位，$128 = 4 \times 32$；多机大 MoE 拓扑详见 [GLM 并行与通信分册](../concepts/glm-5-3-flash-parallel-comm.md)）：

- **副本份数固定不变**：`128` 个逻辑专家各占 `1` 份就已填满全部 `128` 个槽位，没有任何额外名额可分，调 `load_risk_quantile` 不会产生大于 `1` 的副本数。
- **物理位置仍随 `z` 重排**：在带约束 LPT 摆放阶段，`z` 依然决定哪几个高风险专家优先挑卡，并通过 $128 \times 128$ 专家协方差矩阵惩罚同卡共热组合，把容易一起变热的专家拆到不同卡上；只是生成的新位置仍须通过平均与 p95 峰均比不退化的最终筛选才会真正触发换位。

## 对照源码

- **字段、分位数换算与消费（`v0.30.0` 基线）**：`StairConfig.load_risk_quantile` 声明、`z_score = NormalDist().inv_cdf(...)` 与 `(0.5, 1)` 校验见 `ascend_config.py#L217-L244` [C1][C2]；MRv2 控制器接入见 `worker/v2/eplb.py#L37-L60` [C6]；`weighted_moments`、`expert_risk` 与 `plan_layer` 候选生成/筛优分工见 `stair.py#L310-L330` [C3]、`#L380-L396` [C4] 与 `#L1145-L1189` [C5]。
- **公式推导与工程推断**：正态分位数到 `z` 换算、`10 / 12.696` 示意示例、零方差条件、零冗余仅改位置及 6 段（`5.357`）vs 5 段（`12.5`）方差反例均为按固定公式的代数推导 [D]；`z` 过大易无候选通过非退化筛选为工程推断 [I]。
- **官方文档**：`v0.30.0` 官方文档 `expert_parallelism_load_balancer.md#L437-L456` 记载默认 `0.75` 与开区间 `(0.5, 1.0)` [S7]。
- **待核**：本工作区无 NPU 实机环境，尚无不同 `load_risk_quantile` 取值下的实际峰均比、搬运频次与端到端时延实测对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `StairConfig.load_risk_quantile` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文与四版本演进对照。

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
| 标识 | `additional_config["eplb_config"]["stair_config"]["load_risk_quantile"]` |
| 所属类 | `StairConfig` |
| 类型 | `float` |
| 默认表达式 | `0.75` |
| 定义 | `vllm_ascend/ascend_config.py:217` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if not math.isfinite(self.load_risk_quantile) or not 0.5 < self.load_risk_quantile < 1:
    raise ValueError('stair_config.load_risk_quantile must be between 0.5 and one')
````
