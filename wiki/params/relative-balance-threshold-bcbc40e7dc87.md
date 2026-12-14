---
id: relative-balance-threshold-bcbc40e7dc87
title: relative_balance_threshold
type: param
origin: seed
evidence: C
summary: >-
  STAIR 判断某层是否重新规划的相对滞回门槛：当前平衡度 ÷ 上次提交摆法时预测的平衡度 ≤ 本值（默认 0.95，合法范围 (0, 1]）即放行该层，与绝对门槛为「或」关系；从未提交过或锚点为空/NaN 的非零负载层直接放行。仅在 Model Runner V2 动态 STAIR 模式下生效。
aliases:
  - stair_config.relative_balance_threshold
  - 相对平衡阈值
  - 相对滞回门槛
  - STAIR relative balance threshold
relations:
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 这是 stair_config 的一个子键；STAIR 一轮规划的四步、配置前提与回退机制都在父参数页
  - to: eplb
    kind: builds-on
    note: 平衡度是峰均比的倒数，峰均比怎么算在 EPLB 页
  - to: ascend-config-system
    kind: builds-on
    note: 该参数依赖 AscendConfig 的分层解析机制，必须放在 eplb_config.stair_config 下，并受校验与未知键规则约束
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 它管什么相对门槛怎么触发
  为什么存在: 为什么需要相对锚点与绝对门槛如何配合
  开了的代价: 调高调低的代价与逐层触发边界
  调高调低的代价与放到-glm-双机: 调高调低的代价与逐层触发边界
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L218'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L218-L248'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L348-L377'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L398-L435'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1183-L1218'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/eplb.py#L37-L60'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L437-L468'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它管什么，相对门槛怎么触发？

`relative_balance_threshold` 是 [stair_config](stair-config-cca9e594a052.md) 下的相对退化门槛（`float`，默认 `0.95`，合法范围 `(0, 1]`）：它拿某层当前的平衡度除以**上次实际换位时记下的预测平衡度**，比值落到本阈值及以下（`<=`）时就放行该层进入本轮 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 规划。以默认 `0.95` 为例（折合平均峰均比约 $1 / 0.95 \approx 1.053$ 倍），若某层上次换位后记下的预测平均峰均比为 `1.20`，当前窗口平均峰均比升至约 `1.263` 及以上时才会触发这道门。

这里的**平衡度**定义为 $\text{balance} = 1 / \text{平均峰均比}$（`1` 表示各卡完全均匀，越小越不均；峰均比算式见 [EPLB 页](../concepts/eplb.md#怎么算数配对比峰均换位置)）。分式判定等价于：

$$\frac{\text{当前平衡度}}{\text{上次提交时预测的平衡度}} = \frac{\text{上次预测平均峰均比}}{\text{当前平均峰均比}} \le \text{relative\_balance\_threshold}$$

一般线上负载保持默认 `0.95` 即可，仅当均衡层因小幅抖动频繁进入规划时适度下调（如 `0.92`）。它与 [absolute_balance_threshold](absolute-balance-threshold-71578a0c428d.md) 为逻辑「或」关系，任一道门满足即放行规划。该键在 [Model Runner V2（MRv2）](../concepts/model-runner-v2.md) 的动态 STAIR（昇腾默认动态专家负载均衡规划算法）策略中生效（启用前提见 [stair_config](stair-config-cca9e594a052.md)）。

## 事实表

调整 `relative_balance_threshold` 前，先核对锚点来源、门控先后顺序与极端值边界：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]["relative_balance_threshold"]`（`float = 0.95`） | 默认容忍约 5% 的平衡度相对下滑；需 MRv2 + `--enable-eplb` 且策略为动态 `stair` |
| 合法取值 | 有限浮点数且 `0 < 值 ≤ 1`（拒绝布尔值，越界抛 `ValueError`） | `0` 不合法，不能靠写 `0` 关闭该门槛；写负数或大于 `1` 均启动报错 |
| 门控前置顺序 | 全零窗口直接跳过 → 无提交锚点（`None` 或 `NaN`）直接放行 → 比对相对门或绝对门 | 首轮规划所有非零负载层均直接参与，不因缺少锚点或小阈值被拦下 |
| 锚点来源与更新时机 | 分母取最近一次**真正提交**新摆法后写回的**预测**平均峰均比倒数 | 规划了但未采纳（如候选都不优于现状）时锚点不变，下一轮仍拿旧锚点比较 |
| 放行后的裁决 | 候选的平均峰均比和加权 p95 峰均比均不得差于现状，胜出者与现状相同则不搬运 | 触发规划只代表重算候选，不代表必然发生跨卡权重搬运 |
| 极端取值 `1.0` | 只要当前平衡度不高于上次预测值，每轮都通过相对门槛 | 相对滞回防抖基本失效，每轮重算这些层 |

## 为什么需要相对锚点，与绝对门槛如何配合？

EPLB 每次重排都要把专家权重在卡间拷贝（代价见 [EPLB 页代价一节](../concepts/eplb.md#代价多占的显存搬运和等待)）。负载本就存在抖动，若稍有波动就重排，规划器会被噪声牵着反复搬运。STAIR 将滞回（hysteresis，设置迟滞区间防止频繁来回切换）作为固定策略行为、不提供关闭键，而 `relative_balance_threshold` 控制的就是相对滞回的松紧。

**为什么不能只靠绝对下限？** 不同 MoE（混合专家）层的负载形态差异很大：

- **先天偏斜层**：即使调到最优峰均比也降不到很低；若只设绝对下限，这类层每轮都会跌破下限、反复重算。
- **高均衡层**：原本能调到接近 `1.0`；若只靠 `0.90` 绝对下限，要退化将近 10% 才被发现。

用各层上次实际换位时记下的预测值作参照，就能按每层自身基线判断是否明显退化。注意分母取的是**预测**峰均比而非搬完后的实测值，省去了换位后再等一轮采样的延迟。预测阶段假设同一专家的负载均匀摊给各份副本（见 [EPLB 副本一节](../concepts/eplb.md#最热的专家怎么办多放一份副本)）；一旦线上各副本实际分摊不均使预测偏乐观，换位后的实测峰均比起步就会高于预测值，下一轮也更容易再次触及相对门槛。

它与 [absolute_balance_threshold](absolute-balance-threshold-71578a0c428d.md) 为逻辑「或」：绝对门槛只看**当前**平衡度、与锚点无关。若某层最优平衡度始终低于绝对下限，它每轮都会被绝对门槛放行，此时相对门槛不起阻拦作用；反过来，已有锚点且当前平衡度高于绝对下限的层，则只能靠本键放行。

```wiki-diagram
file: param-stair-dual-gate-hysteresis
```

用默认配置（`relative_balance_threshold = 0.95`、`absolute_balance_threshold = 0.90`）对照四组具体数字（**示意**，严格对应 `gated_layer_imbalance` 判据）：

| 场景（示意） | 上次预测峰均比（锚点平衡度） | 当前峰均比（当前平衡度） | 相对比值（$\le 0.95$?） | 绝对值（$\le 0.90$?） | 门控结果 |
| --- | --- | --- | --- | --- | --- |
| A：轻微抖动 | `1.05`（`0.952`） | `1.08`（`0.926`） | $1.05 / 1.08 = 0.972$（否） | `0.926`（否） | **拦截跳过**（过滤噪声） |
| B：好层退化 | `1.02`（`0.980`） | `1.09`（`0.917`） | $1.02 / 1.09 = 0.936$（**是**） | `0.917`（否） | **相对门槛放行**（绝对门槛抓不到） |
| C：先天偏斜层 | `1.18`（`0.847`） | `1.19`（`0.840`） | $1.18 / 1.19 = 0.992$（否） | `0.840`（**是**） | **绝对门槛放行**（相对门槛未触发） |
| D：首轮无锚点 | `None`（未提交过） | `1.03`（`0.971`） | 跳过门槛判断 | 跳过门槛判断 | **直接放行**（非零负载且无锚点） |

## 调高调低的代价与逐层触发边界

以下方向分析基于源码控制流与公式，尚缺相同负载下不同阈值的设备实测对照。

- **调高（靠近 `1.0`）**：对已有上次提交预测值且负载非全零的层，相对门槛变松，小幅退化即可进入规划；取 `1.0` 时只要当前平衡度不高于上次预测值即放行。调高直接增加的是进入规划的次数，是否实际搬运仍取决于候选筛选（平均峰均比与加权 p95 峰均比均不得退化，且胜出摆法须不同于现状）。
- **调低（靠近 `0`）**：相对门槛变紧，需更大幅度退化才会触发，使轻中度负载偏斜持续更多轮次。写 `0` 启动报错；写极小正数虽能压低相对门槛触发，但绝对门槛仍会放行满足其条件的层，且尚未提交过新摆法的层不受两道门槛拦截。
- **未搬运不刷新参考值**：分母仅在某层真正提交新摆法（搬完权重并刷新路由表）后写回。若某轮放行了规划但最终未发生搬运，参考值保持不变，下一轮继续按旧预测值比对。
- **逐层独立判定边界**：触发频率取决于逐层实际负载和上次提交时记录的预测值，无法脱离线上窗口采样静态预估。

## 对照源码

- **字段、门控与公式核对（`v0.30.0` 基线）**：`StairConfig.relative_balance_threshold` 声明与 `(0, 1]` 校验见 `ascend_config.py#L218-L248` [C1][C2]；MRv2 控制器接入见 `worker/v2/eplb.py#L37-L60` [C6]；`placement_imbalance` 见 `stair.py#L348-L377` [C3]，`gated_layer_imbalance` 见 `stair.py#L398-L435` [C4]，`plan_layer` 非退化筛选见 `stair.py#L1183-L1218` [C5][!]。
- **推导与推断边界**：`1 ÷ 0.95 ≈ 1.053` 倍换算、取 `1.0` 时失效及始终低于绝对下限时相对门槛不起阻拦作用均为公式推导 [D]；单层独立锚点动机与预测偏乐观导致次轮再触发为工程推断 [I]。
- **官方文档**：`v0.30.0` 官方文档 `expert_parallelism_load_balancer.md#L437-L468` 写明默认 `0.95`、范围 `(0, 1]`，并指出 STAIR 仅在滞回门槛触发时重排 [S7]。
- **待核**：本工作区无 NPU 实机环境，尚无不同 `relative_balance_threshold` 取值下的实际重排频次与端到端时延对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `StairConfig.relative_balance_threshold` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文与四版本演进对照。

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
| 标识 | `additional_config["eplb_config"]["stair_config"]["relative_balance_threshold"]` |
| 所属类 | `StairConfig` |
| 类型 | `float` |
| 默认表达式 | `0.95` |
| 定义 | `vllm_ascend/ascend_config.py:218` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：
