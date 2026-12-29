---
id: eplb
title: EPLB：按实测热度调整专家放在哪张卡
type: feature
legacyAnchors:
  常见误解: 重新放置专家会改变输出吗
  生产边界与防坑速查表: 启用专家重排的条件
  怎么开: 三套可直接照抄的-eplb-部署配方
  放到-glm-双机本部署没开-eplb: 代价多占的显存搬运和等待
  复杂异构实战对照glm-双机部署下的表现与估算: 代价多占的显存搬运和等待
  异构双机-ep16-对照静态摆法与开启冗余专家的显存估算: 代价多占的显存搬运和等待
  双机-ep16-放置与冗余专家显存推算: 代价多占的显存搬运和等待
  现在的摆法每卡-18-个专家固定不动: 代价多占的显存搬运和等待
  每卡-18-个专家的固定摆法: 代价多占的显存搬运和等待
  如果打开要满足的条件和估算: 代价多占的显存搬运和等待
  开启-eplb-的整除约束跨机搬运与显存推算: 代价多占的显存搬运和等待
summary: >-
  EPLB 让繁忙专家分散到更多卡上。可以根据近期负载逐层调整，也可以在加载权重时直接采用事先测好的摆法。
aliases:
  - EPLB
  - Expert Parallelism Load Balancer
  - 专家负载均衡
  - 在线重均衡
  - 热专家
  - STAIR EPLB
  - 阶梯式重均衡
  - expert_map
  - num_redundant_experts
  - load_collection_phase
  - 冗余专家
  - eplb_config
chapters:
  - '14'
order: 30
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L180-L310'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L825-L835'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/eplb.py#L36-L185'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_eplb.py#L134-L249'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_eplb.py#L293-L325'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/tensor_ops.py#L8-L58'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/eplb_state.py#L209-L235'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/eplb_state.py#L400-L433'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_eplb.py#L761-L839'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/routed_experts.py#L540-L550'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L229-L267'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L652-L680'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/wna16/w4a16.py#L174-L184'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L64-L227'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L600-L642'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L12-L62'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L63-L125'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L303-L321'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L954-L1014'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1273-L1361'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/eplb.py#L21-L69'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/triton/eplb.py#L34-L55'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/policy/stair.py#L692-L728'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/eplb/policy/stair.py#L1190-L1214'
  - 'vllm-ascend@d9945916:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L46-L58'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/token_dispatcher.py#L166-L187'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/token_dispatcher.py#L422-L429'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: moe
    kind: builds-on
    note: 理解逻辑路由、专家函数与训练期静态均衡偏置为何挡不住线上流量偏斜
  - to: collective-communication
    kind: builds-on
    note: 理解热度统计 All-Gather 与专家权重跨卡搬运走的不同通信路径
  - to: cann-hccl
    kind: builds-on
    note: 动态重排时各卡协商 HIXL 直连或回退 Gloo，链路带宽影响迁移耗时
  - to: expert-parallel
    kind: builds-on
    note: 理解专家权重如何按 EP 分配到多张 NPU 以及热点专家造成木桶拖尾的原因
  - to: large-scale-ep
    kind: builds-on
    note: 大规模 EP 将专家摊到几十张卡后每卡仅剩极少专家，冷热对冲减弱、热点失衡显著放大
  - to: balance-scheduling
    kind: alternative-to
    note: Balance Scheduling 在 DP 组准入层按在算请求条数节流；EPLB 则在 MoE 专家层按实测 token–expert 热度重排专家权重与副本位置
contradicts: []
updated: '2026-12-28'
origin: gap
rawSources:
  - raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

## EPLB 是什么？

每张卡都放四个专家，为什么有一张卡会比其他卡忙得多？如果当前这批问题反复选中同一张卡上的两个专家，均分专家数就没有均分计算量。这正是 EPLB（Expert Parallelism Load Balancer）要解决的问题。

[混合专家模型（MoE，Mixture of Experts）](moe.md)里，路由器（router）为每个 token 只挑选少数几个专家；[专家并行（EP，Expert Parallel）](expert-parallel.md)把全部专家分摊到多张 NPU 上，每层先把 token 发往目标专家所在的卡（派发，dispatch），算完再把结果送回源卡加权汇总（收回，combine）。由于后续网络层必须等全部结果返回，最慢那张卡就会拖长整层耗时。启动时按编号均匀切分，只能保证每张卡上的专家**个数**一样多，挡不住线上真实请求集中涌向少数热门专家：

```wiki-diagram
file: eplb-plate-clinic-clone-routing
```

在 MRV2 下，`EplbConfig` V2 有两种模式。`mode: "dynamic"` 默认按负载调整，`mode: "static"` 直接加载保存的摆法。先看动态模式。EPLB 把「统计热度 → 规划新摆法 → 搬运权重换表」做成一个在线闭环（下图用 `2` 张卡、`4` 个专家、窗口 1 两卡分别接 `16` 对与 `4` 对演示）：

```wiki-diagram
file: eplb-cycle
```

把「一个 token 交给一个专家计算」计为一次 **token–expert 配对**（下文简称「一对」），图中示意数字遵循以下四步循环（假定各卡算力相近、专家计算耗时随配对数增长）：

1. **数。** 窗口 1 中，卡 0 上的 `E0、E1` 各接 `8` 对（合计 `16`），卡 1 上的 `E2、E3` 各接 `2` 对（合计 `4`）。卡 1 算完只能干等卡 0。
2. **算。** 后台规划器按热度表排一种新摆法：把 `E1` 和 `E2` 对调，计划两卡各承担 `10` 对。
3. **搬。** 按迁移清单把专家权重在卡间传过去；一层一层异步搬运，收到后写入目标位置并同步替换记录「专家在哪」的映射表。
4. **再数。** 搬完进入下一统计窗口。流量主题变了，`E0` 飙升到 `12` 对，卡 0 再次明显偏忙，于是触发下一轮重均衡。

**EPLB 改变的只是「专家放在哪张卡」，不改 router 给每个 token 挑哪几个专家，也不改专家权重数值本身**，因此每个 token 仍由同一批专家、按同一组路由权重算出结果。

## 为什么需要 EPLB？

**因为专家负载不均会拉长跨卡同步等待路径，而哪几个专家突然变热取决于线上实时流量主题，模型启动时根本排不准。**

在专家计算主导耗时的阶段，接活最多的那张卡最晚交卷，其余卡只能在跨卡收回（combine）同步屏障前干等（过程见 [EP 的负载不均一节](expert-parallel.md#负载不均最慢的卡决定这一层多久)）。一个 token 要依次穿越几十层 MoE，这类木桶等待会逐层叠加。

很多 MoE 模型在训练期就引入了辅助均衡损失或路由器校正偏置，试图让各专家在全量训练语料上被选中的概率大致均匀（见 [MoE 负载一节](moe.md#一批-token-怎样落到专家上负载为什么会不均)）。但这些参数在训练结束后就定型了：线上某一时段如果集中涌入代码补全请求，负责代码的几个专家就会瞬间爆满；下一时段换成客服闲聊，热门的又变成另一批专家。

因此热度只能在运行时持续测量并动态纠偏；至于它付出的常驻显存、搬运带宽与窗口滞后代价，见[代价一节](#代价多占的显存搬运和等待)。除了在线动态重排，也可以把离线测好的专家摆法写成 JSON 文件在启动时直接加载（静态放置模式），之后不再统计与搬运。

## 怎么算？数配对、比峰均、换位置

**EPLB 衡量不均的核心指标是峰均比（Imbalance）：最忙那张卡的配对数 ÷ 所有卡的平均配对数。等于 `1.0` 代表完全均匀，越大说明热点越集中。**

先明确统计口径：每一层 MoE 独立统计，每走完一步就把每个专家这一步接到的配对数累加到本层计数表里，攒够一个窗口再送去规划。它只数配对个数，不测单步微秒耗时——「热门」在这里严格指「接到的 token–expert 配对多」。一个 token 若按 top-$k$ 选了 $k$ 个专家，就贡献 $k$ 对。

配对数变均匀后整条请求能否真正变快，取决于两个条件：上一窗口的流量特征能否代表下一窗口，以及缩短的同步等待能否盖过统计、规划和权重搬运的开销。因此峰均比下降说明负载分布更匀，实际端到端时延收益仍需真机压测验证。

拿前图两个窗口手算一遍（每卡固定 `2` 个物理位置，窗口 2 中 `E0` 独占 `12` 对，无论放到哪张卡，该卡都至少承担 $12 + 2 = 14$ 对）：

$$\text{Imbalance} = \frac{\max_i L_i}{\bar{L}}, \qquad \bar{L} = \frac{16 + 4}{2} = 10$$

| 窗口与摆法（2 卡 4 专家，示意） | 算式 | 峰均比结果 |
| --- | --- | --- |
| 窗口 1 对调前（卡 0 为 `16`，卡 1 为 `4`） | $16 \div 10$ | **1.6** |
| 窗口 1 对调 `E1、E2` 后（每卡 $8 + 2 = 10$） | $10 \div 10$ | **1.0** |
| 窗口 2 只换位置的理论下限（`E0` `12` + `E2` `2`） | $14 \div 10$ | **1.4** |

窗口 1 的问题是「两个热门专家挤在同一张卡」，冷热对调就能降到 `1.0`。窗口 2 截然不同：单个专家 `E0` 自己就占了 `12` 对，已经超过每卡均值 `10`，单靠换位置无论如何都压不破 `1.4`。这时必须启用第二种手段：给最热专家多放一份副本。

## 最热的专家怎么办？多放一份副本

**冗余专家（redundant experts）就是把同一个热门专家的权重在另一张卡上再复制一份。它并没有增加模型的新专家：router 依然只在原来的逻辑专家集合里挑选，选完之后再按固定映射规则决定把 token 发给哪一份物理副本。**

副本所需的物理槽位必须在服务启动时提前留好，运行中不能临时扩槽。每张卡持有的物理位置数等于 `(逻辑专家数 + 冗余专家数) ÷ EP 卡数`，**必须能整除**：在 `4` 专家、`2` 张卡的示意里，冗余数只能取 `0、2、4…`；若配 `1` 个，总共 `5` 个位置分不匀 `2` 张卡，启动就会直接报错。配 `2` 个时，每张卡持有 `3` 个位置。

> **昇腾硬件硬边界**：官方明确规定 **Atlas A2 不支持冗余专家**，`num_redundant_experts` 都必须设为 **`0`**（仅通过冷热专家换位实现均衡）；非零 `num_redundant_experts` 及上述整除配槽规则，**仅适用于 Atlas A3 或昇腾 950（950PR&950DT）硬件**。

规划器排摆法时，先按「同一专家的配对平均分摊给它的各份副本」来估算，于是把 `E0` 放到两张卡各一份，剩下的一个副本槽分给次热的 `E1`：

```wiki-diagram
file: eplb
```

规划时假设副本均分，实际派发要看 token 落在哪一行。假设 `E0` 的 12 对中有 8 对查到卡 0 的副本，4 对查到卡 1 的副本，`E1` 的 4 对则平分。即便专家数和槽位都均分，两张卡仍会相差 4 对。

$$S_{\text{rank}} = \frac{4 + 2}{2} = 3\text{ 个位置/卡}, \qquad \text{Imbalance}_{\text{actual}} = \frac{12}{10} = 1.2$$

| 核算口径（示意：4 专家 + 2 副本，2 卡） | 卡 0 与卡 1 算式 | 结果 |
| --- | --- | --- |
| 规划器理想估计（假定副本均分：`E0` 各 `6`、`E1` 各 `2`） | 每卡 $6 + 2 + 2 = 10$ 对 | 估计峰均比 **1.0** |
| 实际卡 0 负载 | `E0` 的 `8` + `E1` 的 `2` + `E2` 的 `2` | **12 对** |
| 实际卡 1 负载 | `E0` 的 `4` + `E1` 的 `2` + `E3` 的 `2` | **8 对** |
| 实际峰均比 | $12 \div 10$ | **1.2** |

`1.2` 已经明显优于只换位置的 `1.4`，但并不等于规划器假设均分算出的 `1.0`。判断是否均衡，要看执行后每卡实际收到多少对。

## 专家换了位置，token 怎么找到它？

**router 输出的是逻辑专家编号（`E0` 到 `E3`），NPU 显存里按连续编号存放物理槽位（$\text{物理号} = \text{本卡槽位} + \text{卡号} \times \text{每卡槽位数}$）。派发时先选物理副本，再定位它在哪张卡。**

- **按行选副本**。MRV2 先生成 1024 行的 `expert_replica_routing_table`。对逻辑专家 `e`，表中第 `r` 行选择的副本下标为 `(r + EP rank + e) % 副本数`。运行时取 `r = token 行号 % 1024`。
- **按物理号找卡与 `expert_map` 分工**。两张表各司其职：`expert_replica_routing_table` 把逻辑专家映射到当前存放它的物理槽位号，每次权重重排后就地刷新；查到物理号后，用 `物理号 // 每卡槽位数` 找卡、用 `物理号 % 每卡槽位数` 定位卡内槽位。而每张卡持有的 `expert_map` 描述的是**全局物理专家号 → 本卡局部槽位号**（不在本卡时填 `-1`）：在昇腾通算融合 **MC2** 派发路径中，`TokenDispatcherWithMC2` 要求传入 `expert_map` 以确定 `moe_expert_num` 并把已映射物理号的 `topk_ids` 交给融合算子；在 **AllGather** 派发路径中则直接用 `expert_map[topk_ids] != -1` 过滤本卡归属权重。只要各卡持有的物理槽位布局不变，逻辑专家换位仅需更新权重并刷新 `expert_replica_routing_table`，不必每轮重建 `expert_map`。

下图沿用上节的 `2` 卡 × `3` 槽摆法（卡 0 放 `E0/E1/E2`，卡 1 放 `E0/E1/E3`，副本按物理号升序排列），跟踪卡 1 上两个 token 的查表与发包路径：

```wiki-diagram
file: eplb-fig-replica-lookup
```

- **选到非本卡专家（`E2`）**：卡 1 查 `E2` 唯一的物理槽 2，整除 `2 // 3 = 0`、取余 `2 % 3 = 2`，跨卡派发到卡 0 第 2 格。
- **选到热门副本（`E0`）**。卡 1 的第 0 行选 `(0 + 1 + 0) % 2 = 1`，命中物理号 3，即卡 1 的第 0 格。下一行再选 `E0` 就会命中卡 0。

每次搬运权重的收尾动作，就是将新权重写进物理槽位并刷新物理映射和副本周期表。表与权重更新须在**同一步边界内、下一次前向开始前全部完成**：如果下一次前向看到表已指向新槽位而权重还停留在旧专家，token 就会被算错。

## 一轮循环怎么走：数、算、搬

在 `v0.34.0` 中，MRV2 统一由 `AscendEPLBController` 管理专家放置。`--enable-eplb` 打开均衡，`--eplb-config` 管冗余数和采样窗口，`--additional-config` 里的 `eplb_config` 管运行模式、采集阶段和快照路径。

以默认 STAIR 策略为例，重排间隔是 3000 步，窗口只保留最近 1000 步。若前 2000 步忙的是 `E0`，最后 1000 步热点转到 `E1`，这次规划就看后一个窗口。迁移限额控制每轮换多少个位置，达到间隔也可能维持原布局。

- **长滑动窗口与阶梯渐进重排（STAIR）**：由上游 `--enable-eplb` 与 `AscendEPLBController` 驱动，平台补丁将默认策略切为 **`stair`**（默认滑窗 `window_size = 1000`、重排间隔 `step_interval = 3000`、异步重叠 `use_async = true`；设 `use_async = false` 会告警并强制改回 `true`）。它用更长窗口滤除瞬时抖动，并通过双门滞回与单轮搬运限额渐进迁移权重（详细旋钮见 [`stair_config`](../params/stair-config-cca9e594a052.md)）；同时支持 `load_collection_phase` 按步过滤采集阶段（批次内只要含预填充就整步归为 `prefill`，不做逐 token 分开统计），默认关闭 `log_balancedness` 以免引入额外统计通信开销（仅排查时临时开启），且投机推理的草稿模型不会随目标模型自动注册。
- **全组一致性通信协商（HIXL / Gloo）**：未显式指定搬运后端（`communicator`）时，初始化阶段全体 rank 协商是否都具备昇腾直连传输库 **HIXL**（Huawei Xfer Library，高速数据面直连传输库）的相同绑定。全组齐备时走 HIXL 高速直连搬运专家权重；只要任意一张卡不可用或绑定不一致，全组自动安全回退到 CPU 通信通道 **Gloo**，并把未显式指定的 STAIR 单轮搬运限额自动收紧为 `1`，防止慢速搬运阻塞推理。若用户手动指定了 `communicator`，则跳过自动协商直接按指定后端执行。
- **从动态采样转到静态放置**：在 `additional_config.eplb_config` 下配置 [`mode`](../params/mode-11ac6282423a.md)（`"dynamic"` 默认 / `"static"`）与 [`expert_placement_path`](../params/expert-placement-path-0a04e2307bf9.md)（全局 Rank 0 宿主机 `.json` 路径），打通两阶段落地：先在真实业务流量上用 `mode="dynamic"` 配 `expert_placement_path` 跑满至少两轮重排间隔，首次重排前只记初始峰均比，此后只有已生效摆法的实测峰均比严格降低，全局 Rank 0 才原子更新快照；再在线上稳定集群切至 `mode="static"`（仍须传 `--enable-eplb`），加载权重阶段直接由 Rank 0 广播并按快照落位，跳过运行期通信器、暂存缓冲与在线搬运抖动（`load_collection_phase` 与 `stair_config` 在静态模式下静默忽略，仅 `log_balancedness=true` 时做只读观测）。

```wiki-diagram
file: eplb-fig-mrv1-vs-mrv2-stair
```

## 代价：多占的显存、搬运和等待

**EPLB 不是免费午餐：冗余副本和接收区会常驻占用显存，权重搬运会与专家派发争夺链路带宽，规划依据的是上一窗口的历史热度，热点切换过快时就会追不上。**

**常驻显存与搬运暂存区分开算。** 冗余副本每层常驻，动态模式的暂存开销还取决于搬运后端。静态加载不需要在线迁移暂存区。假设每个专家 `10 MiB`，4 层 MoE 用 2 张卡，每层多 2 个副本，动态迁移另预留 3 个槽位的接收区（示意）。

$$M_{\text{extra}} = (4 \times 1 \times 10)_{\text{副本}} + (3 \times 10)_{\text{接收区}} = 40 + 30 = 70\text{ MiB}$$

| 额外显存项（示意：每专家 10 MiB，4 层，2 卡，每卡多 1 槽） | 算式 | 每卡占用 |
| --- | --- | --- |
| 冗余副本常驻显存 | $4\text{ 层} \times 1\text{ 个} \times 10\text{ MiB}$ | **40 MiB** |
| 接收区缓冲（每卡 3 槽共用一套） | $3\text{ 个槽位} \times 10\text{ MiB}$ | **30 MiB** |
| 每卡合计 | $40 + 30$ | **70 MiB** |

落到标准教学标尺 **`Qwen3-30B-A3B`**（`48` 层 MoE，每层 `128` 个路由专家）部署在单机 `8` 卡 `EP = 8` 上（物理卡位与机内高速互联可对照[8 卡服务器主板 3D 拆解](#/hardware?level=2)）：对照 [昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)，BF16 全部路由专家总权重为 `54.000 GiB`（单个路由专家约 `9.00 MiB`），静态均分到 `EP = 8` 时每卡持 $128 \div 8 = 16$ 个专家（`6.750 GiB` 路由权重，叠非专家后单卡共 `7.52 GiB`）。

- **Atlas A2（含 `910B3`）**：硬件不支持冗余专家，`num_redundant_experts` 必须设为 **`0`**，冗余副本额外显存为 `0 MiB`，仅靠冷热专家换位做均衡。
- **Atlas A3 / 昇腾 950**：支持配置非零冗余副本，且必须满足 $(128 + n_{\text{redundant}}) \bmod 8 = 0$（只能取 `8` 的倍数：`0、8、16…`）。以 BF16 为例，配 `num_redundant_experts = 8`（每卡每层多 `1` 槽）每卡常驻多占 $48 \times 1 \times 9.00 = 432\text{ MiB}$（`0.422 GiB`）；配 `16`（每卡每层多 `2` 槽）多占 `864 MiB`（`0.844 GiB`），使用 `W8A8` 量化时对应字节数约减半。

**带宽竞争、步末等待与不宜开启的工况。** 每迁移一个专家，都要把它的权重张量（量化模型还包括对应的缩放系数 scale）在卡间发送出去。尽管通信异步提交，但换表落盘前必须确认搬完，未传完就会产生同步等待，且权重搬运与 MoE 派发/收回共用物理互联链路（跨机 EP 时还会走 **RoCE**）。官方明确给出以下**不建议开启动态 EPLB** 的工况，在这些场景下搬运与统计开销往往超过均衡收益：

- 预填充（P）节点输入序列短于 `1,024` token；
- 解码（D）节点每卡负载低于 `128` token，或单 die 专家数 `> 8`（昇腾 `950DT` 为 `> 16`；接近 `8` 专家/die 时也须先压测验证净收益）；
- 环境前提不达标：开启 EPLB 要求各卡显存与算力一致、互联网络带宽不低于 `10 Gbps` 且容器挂载共享内存 `/dev/shm`；线上常驻务必保持 `log_balancedness = false`，仅排障时临时打开观测 `EPLB step: ... balancedness=...` 与 `Ascend async EPLB cycle committed` 日志。

> **延伸对照（双机 16 卡历史混合部署）**：固定双机 `2×Atlas 800 A2`（`TP8 / DP2 / EP16`）下 `GLM-5.3-Flash` 每卡 `18` 专家的静态摆法，以及假设开启 `16` 个冗余位占 `1,488 MiB`（`43` 层 × `24 MiB` 副本 + `19` 槽接收区）与 `693` 步周期的静态推演，统一归档于 [GLM-5.3-Flash 分册四：双机 TP8/DP2/EP16 组网、通信账与并行耦合](glm-5-3-flash-parallel-comm.md#跨机-ep16-专家分置mc2-与-allgather-选路场景-m-整批账与-eplb)。

## 拓扑感知放置与单卡故障容错

把 EPLB 放到多机或超节点集群（见[超节点时代：CloudMatrix 384 / UB-Mesh 的跨域流量账](large-scale-ep.md#超节点时代cloudmatrix-384--ub-mesh-的跨域流量账)）上运行时，有两笔完全不同的“跨节点成本”切忌混为一谈：

1. **数据面高频成本（每步 token 跨域派发）**：每个 token 穿过每一层 MoE 都要执行 dispatch / combine。只要硬件高速域（机内 HCCS 或超节点 UB 域）覆盖不了整个 EP 组，落到远端节点的路由就会按步支付 $B_{\text{cross-domain}}$ 的 RDMA 带宽与尾时延。
2. **控面低频成本（换表时的专家权重迁移）**：`vllm-ascend` 的 STAIR 策略在落地新摆法时，先后按跨节点迁移次数 `cross_node_migrations` 与同节点远端卡迁移次数 `same_node_remote_migrations` 做拓扑感知平局决胜，并配合单节点迁出/迁入限额与 [`cross_node_transfer_limit`](../params/cross-node-transfer-limit-06ee92260b7a.md) 把单轮跨机权重迁移条数限在预算内，优先用机内换位消化波动、避免 HIXL / RoCE 在换表瞬间打满。

必须看清边界：STAIR 的拓扑决胜限制的是**低频权重迁移的跨机次数**，并不能改变 MRV2 推理期按 1024 行周期表选副本的规则，也不等于自动把高频 token 路由锁死在本机内；因此跨 Pod 场景仍应优先靠拓扑规划把整个 EP 组收进高速域，再由 STAIR 控住低频搬运毛刺。

`v0.34.0` 的 Ascend Worker 启动时会拒绝容错开关。以下缩容逻辑只适用于 `main`。在支持非零 `num_redundant_experts` 且允许容错缩容的集群（如 Atlas A3；Atlas A2 冗余固定为 `0`，Ascend 950 当前暂不支持容错缩容）上，EPLB 预留的冗余副本槽位构成**单卡故障后 MoE 降级续服的必要物理前提**（并非充分条件）：平时副本用于分摊热点，一旦某张 NPU 故障掉线，在满足槽位守恒 $(W-f)S \ge E_{\text{log}}$、且同时通过 `npu_worker_sentinel.py` 的全套运行门禁（`PCP = 1`、全程锁定常规 `MC2`［`enable_fused_mc2 = 0` 且非 `hierarchy`，要求 `npu_moe_distribute_dispatch_v2`］或已完成对称缓冲热身的 `MegaMoe`、具备权重重装能力，并经空批同步与存活引擎确认）后，系统方可重排映射表、置位失效掩码并绕过坏卡降级续服。完整反例核算（`128` 物理槽 vs `112` 逻辑专家）与 KV cache 显存硬件错误（UCE）的隔离边界，见专题页 [一张卡坏了，MoE 为什么还能继续服务？](moe-fault-recovery.md)。

## 三套可直接照抄的 EPLB 部署配方

下面给出三类最典型的昇腾部署命令（单围栏单条 `vllm serve`、无行尾注释，复制即跑）。切记：**Atlas A2 不支持冗余专家，`num_redundant_experts` 必须设为 `0`**；非零 `num_redundant_experts` 仅适用于 Atlas A3 或昇腾 950，且必须满足 `(逻辑专家数 + 冗余数) % EP == 0`。

**配方 A：`v0.34.0` 主基线 · Atlas A2 动态纯换位均衡（`num_redundant_experts = 0`，MRV2 + STAIR）**

```bash
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --quantization ascend \
    --tensor-parallel-size 8 \
    --enable-expert-parallel \
    --enable-eplb \
    --eplb-config '{"num_redundant_experts":0,"window_size":1000,"step_interval":3000}'
```

- Atlas A2 显式指定零冗余，只在现有槽位间换位。上游若未收到冗余数，会按 EP 规模补足整除所需的最少槽位。

**配方 B：Atlas A3 / 昇腾 950 · 含冗余副本动态均衡（`EP = 8` 配 `num_redundant_experts = 8`）**

```bash
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --quantization ascend \
    --tensor-parallel-size 8 \
    --enable-expert-parallel \
    --enable-eplb \
    --eplb-config '{"num_redundant_experts":8,"window_size":1000,"step_interval":3000}' \
    --additional-config '{"eplb_config":{"load_collection_phase":"decode"}}'
```

- **为什么这样配**：仅限支持冗余专家的 Atlas A3 或昇腾 950（Atlas A2 严禁照抄非零冗余数）；`Qwen3-30B-A3B` 有 `128` 个路由专家，配 `8` 个冗余副本满足 `(128 + 8) % 8 == 0`，每卡每层增配 `1` 个热专家槽位；若部署在解码（D）节点，通过 `load_collection_phase: "decode"` 只按解码步采集热度，避免预填充流量干扰统计。还可在 `additional_config.eplb_config` 追加 [`expert_placement_path`](../params/expert-placement-path-0a04e2307bf9.md)（例如 `"/data/eplb/placement.json"`），跑满至少两轮重排间隔且峰均比严格改善后，由全局 Rank 0 更新快照。

**配方 C：`v0.34.0` / `main` EPLB v2 · 静态快照零迁移落位（[`mode="static"`](../params/mode-11ac6282423a.md)）**

```bash
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --quantization ascend \
    --tensor-parallel-size 8 \
    --enable-expert-parallel \
    --enable-eplb \
    --eplb-config '{"num_redundant_experts":0}' \
    --additional-config '{"eplb_config":{"mode":"static","expert_placement_path":"/data/eplb/placement.json"}}'
```

- **为什么这样配**：仍必须传 `--enable-eplb` 开启映射表与槽位分配，但跳过运行期通信器、暂存缓冲与在线迁移抖动。示例按 Atlas A2 保持 `num_redundant_experts: 0`；若在 Atlas A3 / 950 上导入含冗余副本的快照，须保证 `num_redundant_experts`、EP 规模及模型 MoE 层数与快照完全一致，且使用 `auto` / `safetensors` / `pt` 常规加载格式。

## 重新放置专家会改变输出吗

EP 决定初始分布，EPLB 默认关闭。训练期的均衡偏置在推理时固定，线上某类问题突然增多后，仍可能产生热点。启用 EPLB 后，迁移按层异步提交，步末换表或后台规划迟到时可能需要等待。副本使用相同权重，正常均衡保留 router 选中的逻辑专家。

仓库正确性用例比较了开关前后的贪心输出，结果逐字一致。浮点累加顺序或批次改变仍可能带来尾数偏差。压测专用的[强制均衡](../params/enable-force-eplb-b7ec3661121f.md)会改成轮询路由，不能用于精度验证。`enable_force_eplb` 只用于估计理想均衡时的性能上限，要求 MoE 开启 EP 且逻辑专家数可被 EP 规模整除。

## 启用专家重排的条件

| 场景 / 常见坑点 | `v0.34.0` 主基线及跨版约束 | 失败表现与工程处置 |
| --- | --- | --- |
| **在 Atlas A2 上配置非零冗余专家或槽位无法整除** | 官方明确 **Atlas A2 不支持冗余专家**（仅 Atlas A3 / 昇腾 950 支持）；且须满足 `(逻辑专家数 + 冗余数) % EP == 0`，未开 `--enable-eplb` 却设非零冗余或未开 `--enable-expert-parallel` 均会报错 | A2 必须保持 `num_redundant_experts = 0`；违反整除或依赖抛 `(n_expert + n_redundant) % ep_size must be 0`、`EPLB must used in expert parallelism.`、`num_redundant_experts is set to ... but EPLB is not enabled.` |
| **把 `enable_force_eplb` 当成在线均衡** | 它用确定性轮询替代真实路由，模型结果不再可信 | 正式服务与精度验证都要关闭 |
| **动态模式启动失败** | `load_collection_phase` 限 `all / prefill / decode`，不支持弹性 EP、权重卸载和预取 | 核对 `cpu_offload_gb` 和 `offload_group_size`。`use_async=false` 会告警并改回异步 |
| **`v0.34.0` 静态模式踩加载格式、路径或跨节点文件坑** | [`mode="static"`](../params/mode-11ac6282423a.md) 必填 `.json` 路径 [`expert_placement_path`](../params/expert-placement-path-0a04e2307bf9.md) 与 `--enable-eplb`，仅全局 Rank 0 读盘；禁用 `sharded_state` / `runai_streamer_sharded` / `tensorizer` / `ipc_cache` / `bigtensorloader` | 漏路径或用禁用格式启动抛 `ValueError`；动态导出未跑满两轮重排不会写盘；静态导入前确保快照位于 Rank 0 可访问路径且拓扑一致 |
| **HIXL 跨卡绑定不一致或生产误留 `log_balancedness=true`** | 未显式设 `communicator` 时做全组 HIXL 协商，任一卡不齐即全组回退 CPU Gloo 并把未设 STAIR 搬运限额压到 `1`；`log_balancedness=true` 会引入额外统计通信开销 | 查日志确认 HIXL 命中情况，切勿盲目硬指定 `communicator` 绕过安全回退；生产保持 `log_balancedness=false` |
| **量化格式不支持或 `W4A8 MXFP` / `FP8` 跨版分歧** | 支持 `BF16 / FP16`、`W8A8`（含动态）、`W4A8` 与 950 `W4A4/W8A8 MXFP`；显式拒绝 `W4A16` / `W4A16 MXFP`（`supports_eplb = False`）；`W4A8 MXFP` 在 `v0.34.0` 文档拒启、`main` 在 950PR/950DT 上支持（NZ 权重 + ND scale），`main` 另明确拒绝分块 `FP8` | 生产优先选用完成回归验证的 `W8A8` / `BF16`；不支持的格式启动期即报 `EPLB is not supported ...` |
| **小批次、短输入或过多每 die 专家数盲目开启动态重排** | 官方不建议在输入 `< 1,024` token 的 P 节点、每卡 `< 128` token 或每 die `> 8` 专家（950DT 为 `> 16`）的 D 节点开启；且要求 `>= 10 Gbps` 网络与容器挂载 `/dev/shm` | 先用线上真实流量核对峰均比与压测净收益，确认专家计算拖尾为主瓶颈后再开启 |

## 对照源码

### 源码位置


- `StairConfig`、`EplbConfig` 和 `enable_force_eplb` 的告警与路由替换见 [C1][C2][C10]。上游窗口默认值、EP 依赖与自动补足槽位见 [C14][C15][C12]。
- MRV2 控制器与静态加载入口见 [C3]，平台校验见 [C20]。HIXL 协商和 STAIR 默认值见 [C4][C5]。
- 副本表生成、刷新、快照导出和分层提交分别见 [C6][C7][C8][C9]。快照更新判据与强制均衡的测量边界见 [S11]。W4A16 的支持标记见 [C13]。
- **MRV2 的副本选择、`expert_map` 派发与 STAIR 拓扑决胜**：副本周期表查询见 `ops/fused_moe/eplb.py` 与 `ops/triton/eplb.py`[C21][C22]；MC2 派发路径校验 `expert_map` 并据其长度计算 `moe_expert_num`、AllGather 路径用 `expert_map[topk_ids] != -1` 过滤本卡归属专家见 `ops/fused_moe/token_dispatcher.py`[C26][C27]；STAIR 策略每节点迁移限额及 `cross_node_migrations` / `same_node_remote_migrations` 拓扑平局决胜见 `distributed/eplb/policy/stair.py`[C23][C24]（`main` 延续该逻辑）。
- **官方文档与实测/推导边界**：不建议开启工况（`< 1,024` / `> 8` / `< 128`）、Atlas A2 禁冗余专家与量化矩阵见 `expert_parallelism_load_balancer.md` 前段 [S16]，`main` 的 W4A8 MXFP 和分块 FP8 变动见 [S25]，MRV2 参数表见中段[S17]，`>= 10 Gbps`、`/dev/shm` 与监控日志关键字见末段[S18]。`Qwen3-30B-A3B` 在 `EP=4 → EP=8` 路由权重减半（`14.27 → 7.52 GiB`，单专家约 `9.00 MiB`）采自 `Ascend 910B3` 真机快照[M19]；2 卡 4 专家峰均比（`1.6 → 1.0 / 1.4 → 1.2`）、4 层 `70 MiB` 示意显存及 A3/950 `EP=8` 下 `8` 冗余专家多占 `432 MiB`/卡均为基于代码公式的静态推导[D]。待核：线上真实业务流量下不同 `stair_config` 参数及动/静模式对端到端 P99 TPOT 尾时延的实机压测对照[I]。
