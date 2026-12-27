---
id: absolute-balance-threshold-71578a0c428d
title: absolute_balance_threshold
type: param
summary: >-
  STAIR 判断某层是否重新规划的绝对滞回门槛：当前均衡度（平均峰均比的倒数）跌至本值（默认 0.90，约合峰均比 1.11，合法范围 (0, 1]）及以下即放行该层进入规划，与相对门槛为「或」关系。仅在 Model Runner V2 动态 STAIR 模式下生效。
aliases:
  - stair_config.absolute_balance_threshold
  - 绝对平衡阈值
  - 绝对滞回门槛
  - STAIR absolute balance threshold
origin: seed
evidence: C
verified:
  - releases/v0.30.0
updated: '2026-12-02'
legacyAnchors:
  一句话: 它管什么绝对门槛与相对门槛怎么配合
  为什么存在: 为什么仅有相对门槛还不够
  开了的代价: 调高调低的边界与策略生效前提
  调高调低的边界与放到-glm-双机: 调高调低的边界与策略生效前提
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L219'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L218-L248'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L348-L377'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L398-L435'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1183-L1218'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/eplb.py#L37-L60'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L437-L468'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
relations:
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 这是 stair_config 的双门滞回子键之一；STAIR 四步规划流程与 MRv2 入口见父参数页
  - to: eplb
    kind: builds-on
    note: 绝对门槛比较的平衡度是 EPLB 峰均比的倒数，重排与搬运代价见 EPLB 页
  - to: load-window-bins-cc21068b082d
    kind: builds-on
    note: 绝对门槛所比较的均衡度基于压缩后的负载窗口计算，因此窗口分段方式影响门槛是否触发
  - to: ascend-config-system
    kind: builds-on
    note: 该参数通过 AscendConfig 的 JSON 子配置层级解析，受 stair_config 嵌套校验与未知键规则约束
---
## 它管什么，绝对门槛与相对门槛怎么配合？

**只要某层本轮窗口算出的均衡度落到 `absolute_balance_threshold` 及以下（`<=`，默认 `0.90`），STAIR（昇腾默认动态专家负载均衡规划算法）就会直接放行该层进入本轮 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 规划。**

它是 [stair_config](stair-config-cca9e594a052.md) 下的绝对滞回门槛（`float`，合法范围 `0 < 值 ≤ 1`）。均衡度定义为 [EPLB 峰均比](../concepts/eplb.md#怎么算数配对比峰均换位置)的倒数：先在压缩后的每个时间段算「最忙卡负载 ÷ 各卡平均负载」，按样本步数加权平均后再取倒数（完全均匀为 `1`，越不均越小）。默认 `0.90` 约合平均峰均比 `1.11`，即最忙卡负载比各卡均值高出约 11% 时触发本门槛。

全零负载窗口会先直接跳过；非零且已有上次提交参考值的层，本键与盯相对退化的 [relative_balance_threshold](relative-balance-threshold-bcbc40e7dc87.md) 构成逻辑「或」，任一道门满足即放行规划。一般负载保持默认 `0.90` 即可，仅当先天偏斜层持续低于 `0.90` 导致每轮重复跑无用规划时才适度下调。该键在 [Model Runner V2（MRv2）](../concepts/model-runner-v2.md) 动态 STAIR 模式下生效（`v0.34.0+` 若切到 `mode="static"` 静态模式则不实例化 STAIR）。

## 事实表

调整 `absolute_balance_threshold` 前，先核对均衡度口径、门控前置顺序与进规划后的裁决条件：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["eplb_config"]["stair_config"]["absolute_balance_threshold"]`（`float = 0.90`） | 默认对应平均峰均比约 `1.11`；需开启 MRv2 动态 EPLB 且策略为 `stair` |
| 合法取值 | 有限浮点数且 `0 < 值 ≤ 1`（拒绝布尔值，越界抛 `ValueError`） | 写 `0` 会启动失败；对非负负载与 $R$ 张卡，均衡度存在数学下界 $1/R \le \text{balance} \le 1$，因此只要阈值 `< 1/R`（如 EP4 下 `< 0.25`，单测下边界用 `0.000001`）即已彻底关闭绝对门 |
| 门控前置顺序 | 全零窗口跳过 → 非零且无提交锚点（`None`/`NaN`）直接放行 → 相对或绝对门（含 `≤`） | 首轮所有非零负载层均进规划；关闭绝对门既关不掉相对门，也拦不住无锚点层 |
| 均衡度口径 | 按压缩窗口各段「最忙卡负载 ÷ 各卡均值」做步数加权平均，再取倒数（满足 $1/R \le \text{balance} \le 1$） | 衡量压缩后各段的加权平均峰均比，压箱改变分段边界时均衡度不保证单调升降 |
| 进规划不等于搬运 | 候选的平均峰均比和加权 p95 峰均比均需不劣于现状（`<=`，允许指标打平）；最终仅当胜出物理摆法异于现状时才搬运 | 写 `1` 会拆掉绝对侧滞回让所有非零负载层每轮重算（全零窗口层仍跳过），但胜出摆法与现状物理位置相同时仍不会触发权重拷贝 |

## 为什么仅有相对门槛还不够？

每次 EPLB 重排都要跨卡拷贝专家权重并等待同步（代价见 [EPLB 页代价一节](../concepts/eplb.md#代价多占的显存搬运和等待)），不能随小抖动反复搬运；STAIR 将双门滞回（hysteresis，设置迟滞区间防止频繁来回切换）作为策略固有行为、无法关闭，仅开放两个阈值调节松紧。

**单相对门槛会留下「低锚点停滞盲区」**：假设某层上一轮受 [rank_transfer_limit](rank-transfer-limit-99529b37d91d.md) 或 [cross_node_transfer_limit](cross-node-transfer-limit-06ee92260b7a.md) 等搬运限额所限，落定时的预测平衡度本身就不高（例如只有 `0.85`）。若只有默认 `0.95` 的相对门，要等到它跌至 $0.85 \times 0.95 = 0.8075$ 及以下才放行——在 `(0.8075, 0.85]` 区间内（例如当前 `0.81`），该层都会被相对门拦住，长期停滞在明显不均的状态。

绝对门槛补的正是这个缺口：不管历史锚点是多少，只要当前平衡度在 `0.90` 及以下，每一轮都会放行该层继续尝试改进。

```wiki-diagram
file: param-stair-dual-gate-hysteresis
```

源码注释未公开 `0.90` 的标定场景或推导过程；官方特性文档建议一般负载保持 STAIR 默认值，仅在实测需要时再调整。

## 调高调低的边界与策略生效前提

它是一道放行规划的阈值而非直接搬运开关；以下方向分析由配置校验和规划源码推导，尚无不同阈值下的端到端时延或吞吐实测对照。

- **调高（往 `1` 靠）**：在同一负载窗口与历史锚点下，进入规划的层集合只增不减，CPU 上执行副本数搜索与带约束 **LPT**（最长任务优先，按风险从高到低优先摆进最轻卡）的开销随之增加。极端写 `1` 时，因均衡度上界本身就是 `1`，`<= 1` 恒成立，所有非零窗口层每轮都会进入规划，相当于拆掉了绝对侧滞回。
- **调低（往 `0` 靠）与 $1/R$ 数学下界**：绝对门槛变紧，主要由相对门槛起作用；受搬运限额所限、落定时均衡度本就不高的层若未继续退化，就会一直停留在偏斜状态。对于 $R$ 张卡上的非负负载，每段最忙卡负载不超过全卡总负载（$R \times$ 均值），故峰均比恒在 $[1, R]$ 内，均衡度恒满足 $1/R \le \text{balance} \le 1$。因 `0` 无法通过校验，只要把本值设为任意小于 $1/R$ 的正数（例如 `EP4` 下取 `0.20`，不必非写单测用的 `0.000001`），绝对门槛就恒不触发。
- **门控放行不等于实际搬运**：
  - **指标打平 vs 物理摆法相同**：候选筛选只要求预测平均峰均比与加权 p95 峰均比（升序按样本步数累计达到 95% 位置的分段值）均不退化（`<=` 现状，即允许指标打平的候选参与排序），再按最小平均峰均比与迁移数平局键选优；只有最终胜出方案的**物理专家排布与现状不同**时，才实际拷贝权重。
  - **窗口分段对均衡度的非单调影响**：均衡度基于至多 [load_window_bins](load-window-bins-cc21068b082d.md) 段计算，压缩段数并不保证单调推高均衡度——即便最忙卡在各步之间交替轮换，压箱后均衡度仍可能反向下降。例如两张卡四步负载依次为 `(100, 0)`、`(1, 2)`、`(100, 0)`、`(1, 2)`（最忙卡在卡 0 与卡 1 间轮换）：原 4 段各段峰均比为 `2, 4/3, 2, 4/3`、均峰均比 `5/3`（均衡度 `0.600`）；压成 2 段后每段均为 `(50.5, 1)`，峰均比升至 `101/51.5 ≈ 1.961`（均衡度跌至 `≈ 0.510`），反而更容易触发绝对门槛。
- **策略生效前提**：只有实际选中动态 STAIR（MRv2 下开启 `--enable-eplb`、`policy == "stair"`，且 `v0.34.0+` 未设为 `mode="static"`）时，两道门才会参与规划（启用条件见 [stair_config](stair-config-cca9e594a052.md)）。

## 对照源码

- **字段、门控与裁决核对（`v0.30.0` 基线）**：`StairConfig.absolute_balance_threshold` 声明与 `(0, 1]` 范围校验见 `ascend_config.py#L219, #L218-L248` [C1][C2]；MRv2 控制器接入见 `worker/v2/eplb.py#L37-L60` [C6]；`placement_imbalance` 加权 mean 与最近秩 p95 见 `stair.py#L348-L377` [C3]，`gated_layer_imbalance` 按全零跳过 → 无锚点/`NaN` 放行 → 绝对或相对门控执行见 `stair.py#L398-L435` [C4][!]，`plan_layer` 非退化筛选与平局排序见 `stair.py#L1183-L1218` [C5]。
- **公式推导核对**：默认 $1 / 0.90 \approx 1.11$ 峰均比换算、上次 `0.85` 在 `(0.8075, 0.85]` 停滞且跌至 `≤ 0.8075` 才开相对门、写 `1` 使非零负载层恒触发、$1/R \le \text{balance} \le 1$ 数学下界以及最忙卡轮换反例 `(100,0),(1,2),(100,0),(1,2)`（4 段 `0.600` → 2 段 `0.510`）均为公式推导 [D]。
- **官方文档**：`v0.30.0` 官方文档 `expert_parallelism_load_balancer.md#L437-L468` 列出默认 `0.90`、范围 `(0, 1]`，并建议一般负载保持默认 [S7]。
- **待核**：本工作区无 NPU 实机环境，尚无不同 `absolute_balance_threshold` 取值下的实际重排频率与端到端吞吐实测对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `StairConfig.absolute_balance_threshold` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文与四版本演进对照。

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
| 标识 | `additional_config["eplb_config"]["stair_config"]["absolute_balance_threshold"]` |
| 所属类 | `StairConfig` |
| 类型 | `float` |
| 默认表达式 | `0.9` |
| 定义 | `vllm_ascend/ascend_config.py:219` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：
