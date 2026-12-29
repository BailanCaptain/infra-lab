---
id: load-window-bins-cc21068b082d
title: load_window_bins
type: param
summary: >-
  STAIR 在分析上游 EPLB 负载窗口前按时间顺序压缩的最多分段数：默认 64，合法范围 2–256。每段保留段均负载与步数权重，后续均衡度、p95 峰均比、方差与协方差均基于压缩后的分段计算。
aliases:
  - stair_config.load_window_bins
  - 负载窗口分段数
  - 负载窗口压缩箱数
  - STAIR load window bins
origin: seed
evidence: C
verified: [releases/v0.34.0]
updated: '2026-12-29'
legacyAnchors:
  一句话: 它管什么分段压缩怎么切
  为什么存在: 为什么先压缩压缩后什么不变什么会变
  开了的代价: 调大调小的反直觉边界与调参前提
  调大调小的反直觉边界与放到-glm-双机: 调大调小的反直觉边界与调参前提
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L217'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L217-L242'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/policy/stair.py#L279-L330'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/policy/stair.py#L348-L377'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/eplb.py#L53-L77'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L270-L301'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
relations:
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 这是 stair_config 第一步窗口压缩的子键；STAIR 四步规划流程与 MRv2 入口见父参数页
  - to: eplb
    kind: builds-on
    note: 压缩的对象是 EPLB 收集的逐专家负载窗口，重排与峰均比计算基础见 EPLB 页
  - to: ascend-config-system
    kind: builds-on
    note: load_window_bins 必须放在 additional_config.eplb_config.stair_config 层级中，其配置方式依赖 AscendConfig 的分层解析机制
---
## 它管什么，分段压缩怎么切？

`load_window_bins` 是 [stair_config](stair-config-cca9e594a052.md) 下的整数参数（默认 `64`，合法范围 `2–256`），决定 **STAIR**（[Model Runner V2（MRv2）](../concepts/model-runner-v2.md) 默认的动态 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 规划算法）在分析负载前，把上游收集的逐步负载窗口**按时间顺序压缩成至多多少段**。常规场景保持默认 `64` 即可；调大能保留更细的时间起伏结构，调小则减少后续候选评估扫描的分段数。

上游负载窗口记录最近若干步中每一步、每层、每个专家处理的词元数。STAIR 不直接逐步运算，而是把样本聚合成 `min(窗口步数, load_window_bins)` 个连续时间箱（bin），每段保留段均负载（或局部聚合时的负载和）与步数权重——并非随机抽 64 个时间点。

后续所有规划统计——判断是否放行规划的均衡度、筛候选所用的平均与加权 p95 峰均比（升序按样本步数累计至 95% 位置的分段峰均比）、风险估计所需的均值、方差与协方差——全部基于压缩后的这些段计算。例如上游默认窗口长度为 `1,000` 步时，压成 `64` 段相当于每段合并 `15` 或 `16` 步（实际步数取决于上游 EPLB 窗口参数）。该键在 MRv2 动态 STAIR 模式下生效（启用条件见 [stair_config](stair-config-cca9e594a052.md)）。

## 事实表

调整 `load_window_bins` 前，先核对分段切法以及压缩前后哪些统计量不变、哪些会变：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]["load_window_bins"]`（`int = 64`） | 只配这一项时其余 STAIR 字段取默认；需启用 MRv2 动态 EPLB 且策略为 `stair` |
| 合法取值 | 整数 `2`–`256`（拒绝布尔值，越界抛 `ValueError`） | 不能写 `1` 把整个窗口并成一段（尽管内部压缩函数接口允许 `max_bins=1`，公开配置锁死在 `2–256`） |
| 切段方式 | 段数 `= min(窗口步数, load_window_bins)`；边界向下取整，各段步数最多差 1 | 严格保持时间顺序合并相邻步；窗口步数不超过本值时每步自成一段，调大不起作用 |
| 输入校验 | 要求三维 `[steps, layers, experts]` 负载数组，步数非零且数值有限非负 | 不会接受负数、`NaN` 或空窗口 |
| 压缩后不变项 | 按各段步数加权求出的全窗口平均负载与压缩前完全一致 | 「哪个专家全窗平均更热」不受段数影响 |
| 压缩后变化项 | 每段先平均再求峰均比（零负载段按 `1` 处理），平均/p95 峰均比及方差、协方差均按段算 | 段内短时尖峰被平滑，只保留段间起伏；重切边界后均衡度与方差均不保证随段数单调变化 |

## 为什么先压缩，压缩后什么不变、什么会变？

原始负载窗口跨度往往达到上千步（例如 1,000 步 × 每层数百个专家）。STAIR 为一层规划时要评估数十个候选摆法，逐一重算窗口均衡度与 p95，还要计算专家两两之间的协方差矩阵——这些计算量与送入评估的样本段数成正比。先把窗口压成至多 64 段，控制的是压缩后交给候选评估与统计计算的样本规模。需要注意，压缩本身仍须读取全部原始窗口并求各段和/均值，预处理开销仍随原始窗口长度增长，不能误解为「整条规划流程与窗口长度无关」。

同时，单步负载受偶然到达的词元影响较大。按时间顺序把相邻十几步合并，既能降低单步噪声，又能保留「一段时间某批专家热、过一阵换另一批专家热」的阶段性起伏——STAIR 计算协方差以识别「一起变热的专家」，依赖的正是这种段间时间起伏。

```wiki-diagram
file: param-load-window-bins-compression
```

用上图 A 区的五步负载（一层、两专家，教学假设非实测）验证「什么不变、什么消失」：专家 A 依次承担 `2, 6, 0, 4, 8`，专家 B 依次承担 `8, 4, 10, 6, 2`。当 `load_window_bins = 2` 时，边界向下取整为 `0, 2, 5`：

- **第一段（权重 2 步）**：A 均 $(2+6)/2 = 4$，B 均 $(8+4)/2 = 6$。
- **第二段（权重 3 步）**：A 均 $(0+4+8)/3 = 4$，B 均 $(10+6+2)/3 = 6$。
- **结果**：按步数加权后，全窗口均值仍精确为 A=4、B=6；但两段均值完全相等、去均值偏差全为零，压缩后的方差与协方差全部归零——原始五步内的段内起伏在段内平均时已经丢失。源码说明此步按时间顺序精确加权压缩，但未给出默认值 `64` 的公开标定推导。

## 调大调小的反直觉边界与调参前提

以下方向性质由源码分段与加权矩公式决定，尚无不同段数下的规划耗时或均衡度实测对照：

- **调大（往 `256` 靠）与调小（往 `2` 靠）的确定边界**：当原始窗口步数大于当前设置时，调大段数能保证保留更细的时间起伏细节（原始步数不超过 `256` 时写 `256` 等于不压缩），同时线性增加每个候选重算峰均比与求协方差所遍历的分段数；至于压缩后方差大小、协方差估计的稳定性与整轮 CPU 实际规划耗时，还共同取决于原始样本步数、真实路由波动形态及候选回溯次数，不能单凭段数增减断定「必然降噪」或「必然变快」。
- **均衡度反向下降反例（调小未必让[两道滞回门槛](absolute-balance-threshold-71578a0c428d.md)更难打开）**：因为「先求段内平均负载、再算峰均比」不等于「先算每步峰均比、再取平均」。设两张卡各放 1 个专家，四步负载依次为 `(1000, 0)`、`(1, 1)`、`(1, 1)`、`(1, 1)`（见上图 B 区，按源码公式手算）：

| 分段设置 | 各段负载（步数权重） | 各段峰均比 | 加权平均峰均比 | 平衡度（`1 / 峰均比`） |
| --- | --- | --- | --- | --- |
| 原 `4` 段 | `(1000, 0)`、`(1, 1)` × 3（各占 `1` 步） | `2, 1, 1, 1` | `1.25` | **`0.800`** |
| 压成 `2` 段 | `(500.5, 0.5)` 与 `(1, 1)`（各占 `2` 步） | `≈ 1.998, 1` | `≈ 1.499` | **`≈ 0.667`（反向下降）** |

  若该层已有历史锚点、相对门槛未触发且绝对阈值设为 `0.70`，压成 `2` 段反而会让它从跳过变成放行规划。
- **重切边界导致方差与加权 p95 非单调**：改变段数会重新切分整数边界，较少段并非较多段的简单两两合并，因此压缩后方差及 [load_risk_quantile](load-risk-quantile-d89a080ba048.md#调高调低与窗口分段的交互边界) 所乘波动项均不随段数单调变化；加权 p95 同样基于段峰均比计算而非原始逐步 p95。
- **调参前提**：段数会同时改变风险估计和滞回门槛的统计输入，调整前须对照线上实际配置的 EPLB 采集窗口长度与采样阶段一并评估。

## 对照源码

- **字段、压缩与统计实现（`v0.34.0` 基线）**：`StairConfig.load_window_bins` 声明与 `2..256` 校验见 `ascend_config.py#L217-L242` [C1][C2]；MRv2 控制器接入见 `worker/v2/eplb.py#L53-L77` [C5]；边界向下取整、局部加和分箱、全窗口压缩与加权矩见 `stair.py#L279-L330` [C3]，加权均值与最近秩 p95 峰均比（零负载段按 1 处理）见 `stair.py#L348-L377` [C4]。
- **推导与推断边界**：五步方差归零、四步均衡度反向下降、段数减少不消除原始窗口扫描开销均由公式推导 [D]；协方差稳定性与实际耗时依赖样本形态为统计推断 [I]。
- **官方文档**：`v0.34.0` 官方文档 `expert_parallelism_load_balancer.md#L270-L301` 记录默认值 `64` 与范围 `2–256` [S6]。
- **待核**：本工作区无 NPU 实机环境，尚无不同 `load_window_bins` 取值下的实际规划耗时、协方差估计稳定性与端到端吞吐对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `StairConfig.load_window_bins` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["eplb_config"]["stair_config"]["load_window_bins"]` |
| 所属类 | `StairConfig` |
| 类型 | `int` |
| 默认表达式 | `64` |
| 定义 | `vllm_ascend/ascend_config.py:217` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if not 2 <= self.load_window_bins <= 256:
    raise ValueError('stair_config.load_window_bins must be between 2 and 256')
````
