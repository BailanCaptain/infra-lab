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
  EPLB 在推理运行期统计每个专家接到的 token–expert 配对数，按峰均比重排专家卡位并在支持硬件（Atlas A3 / 昇腾 950，Atlas A2 须保持冗余数为 0）上增设副本，再逐层异步搬运权重并原子换表，v0.34.0+ 进一步支持静态快照零迁移落位。
aliases:
  - EPLB
  - Expert Parallelism Load Balancer
  - 专家负载均衡
  - 在线重均衡
  - 热专家
  - dynamic_eplb
  - STAIR EPLB
  - 阶梯式重均衡
  - SwiftBalanceEplb
  - FlashLB
  - expert_map
  - log2phy
  - num_redundant_experts
  - load_collection_phase
  - 冗余专家
  - eplb_config
chapters:
  - '14'
order: 30
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L240-L335'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L690-L700'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/eplb.py#L20-L85'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_eplb.py#L150-L245'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_eplb.py#L285-L318'
  - 'vllm-ascend@c09d3e20:vllm_ascend/eplb/core/eplb_utils.py#L50-L162'
  - 'vllm-ascend@c09d3e20:vllm_ascend/eplb/eplb_updator.py#L30-L155'
  - 'vllm-ascend@c09d3e20:vllm_ascend/eplb/core/eplb_worker.py#L300-L410'
  - 'vllm-ascend@c09d3e20:vllm_ascend/eplb/core/eplb_device_transfer_loader.py#L30-L135'
  - 'vllm-ascend@c09d3e20:vllm_ascend/eplb/adaptor/vllm_adaptor.py#L60-L170'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/parallel_state.py#L165-L175'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L572-L585'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/wna16/w4a16.py#L175-L185'
  - 'vllm@ced6857a:vllm/config/parallel.py#L58-L195'
  - 'vllm@ced6857a:vllm/config/parallel.py#L525-L565'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L12-L90'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L92-L166'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L470-L499'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L954-L1014'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L965-L1018'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/eplb.py#L7-L34'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/triton/eplb.py#L26-L30'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L692-L728'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/eplb/policy/stair.py#L1190-L1214'
verified:
  - releases/v0.30.0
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
    note: 一代执行器走独立 dynamic_eplb HCCL 组逐层异步搬运，新一代执行器 STAIR 协商全组 HIXL 直连或安全回退 Gloo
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
updated: '2026-12-06'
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

EPLB 把「统计热度 → 规划新摆法 → 搬运权重换表」做成一个在线闭环（下图用 `2` 张卡、`4` 个专家、窗口 1 两卡分别接 `16` 对与 `4` 对演示）：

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

> **昇腾硬件硬边界**：官方明确规定 **Atlas A2 不支持冗余专家**，在 Atlas A2 上无论使用哪一代执行器，`num_redundant_experts` 都必须设为 **`0`**（仅通过冷热专家换位实现均衡）；非零 `num_redundant_experts` 及上述整除配槽规则，**仅适用于 Atlas A3 或昇腾 950（950PR&950DT）硬件**。

规划器排摆法时，先按「同一专家的配对平均分摊给它的各份副本」来估算，于是把 `E0` 放到两张卡各一份，剩下的一个副本槽分给次热的 `E1`：

```wiki-diagram
file: eplb
```

以下用 MRV1 举例。系统不会实时探测各副本的空闲程度。每个 token 选中带副本的专家后，去往哪一份副本由发起卡的编号（在叠加张量并行时还混入专家编号）按确定性规则查表决定。示意里两卡各有一份 `E0`，恰好让每张卡优先使用本卡那份副本；因此 `E0` 的 `12` 对最终按 token 的来源卡分布拆分（设 `8` 对来自卡 0、`4` 对来自卡 1，`E1` 的 `4` 对两边各 `2` 对）：

$$S_{\text{rank}} = \frac{4 + 2}{2} = 3\text{ 个位置/卡}, \qquad \text{Imbalance}_{\text{actual}} = \frac{12}{10} = 1.2$$

| 核算口径（示意：4 专家 + 2 副本，2 卡） | 卡 0 与卡 1 算式 | 结果 |
| --- | --- | --- |
| 规划器理想估计（假定副本均分：`E0` 各 `6`、`E1` 各 `2`） | 每卡 $6 + 2 + 2 = 10$ 对 | 估计峰均比 **1.0** |
| 实际卡 0 负载 | `E0` 的 `8` + `E1` 的 `2` + `E2` 的 `2` | **12 对** |
| 实际卡 1 负载 | `E0` 的 `4` + `E1` 的 `2` + `E3` 的 `2` | **8 对** |
| 实际峰均比 | $12 \div 10$ | **1.2** |

`1.2` 已经明显优于只换位置的 `1.4`，但并不等于规划器假设均分算出的 `1.0`。需要注意：日志里打印的旧/新摆法估计峰均比同样采用副本均分假设，因此日志显示 `1.0` 不能直接等同于逐卡真实负载均衡。

## 专家换了位置，token 怎么找到它？

**router 输出的是逻辑专家编号（`E0` 到 `E3`），NPU 显存里按连续编号存放物理槽位（$\text{物理号} = \text{本卡槽位} + \text{卡号} \times \text{每卡槽位数}$）。每张卡、每一层 MoE 维护两张翻译表完成映射：**

- **第一张表（`expert_map`）**：回答「这个逻辑专家在不在本卡、存在第几格」，不在本卡记 `-1`。本卡执行分组矩阵乘时靠它定位权重。
- **MRV1 的第二张表（`log2phy`）**：回答「从本卡发出的 token 命中该专家时，应当发往哪个物理槽位」。派发（dispatch）靠它整除算出目标卡（`物理号 // 每卡槽位数`），取余算出目标卡内槽位（`物理号 % 每卡槽位数`）。

下图沿用上节的 `2` 卡 × `3` 槽摆法（卡 0 放 `E0/E1/E2`，卡 1 放 `E0/E1/E3`，对应纯专家并行即 `tp_size = 1` 就近选本地副本分支），跟踪卡 1 上两个 token 的查表与发包路径：

```wiki-diagram
file: eplb-fig-replica-lookup
```

- **选到非本卡专家（`E2`）**：卡 1 查 `log2phy[E2] = 物理 2`，整除 `2 // 3 = 0`、取余 `2 % 3 = 2`，跨卡派发到卡 0 第 2 格。
- **选到热门副本（`E0`）**：卡 1 查 `log2phy[E0] = 物理 3`，整除 `3 // 3 = 1`、取余 `3 % 3 = 0`，直接命中卡 1 第 0 格副本，零跨卡传输（在纯专家并行 `tp_size = 1` 下，MRV1 优先选本卡副本，无本卡副本时按 `ep_rank % 副本数` 确定性选取；若叠加张量并行 `tp_size > 1`，挑副本规则会混入 TP 组号与专家编号，不保证总落在本卡）。

每次搬运权重的收尾动作，就是将新权重写进物理槽位并更新这两张表。表与权重更新须在**同一步边界内、下一次前向开始前全部完成**：如果下一次前向看到表已指向新槽位而权重还停留在旧专家，token 就会被算错。

## 一轮循环怎么走：数、算、搬

**在 `v0.30.0` 主基线中，EPLB 按执行器代际分为两条互斥路线：一代执行器（Model Runner V1）采用「600 步数 / 50 步算 / L 步搬」三段固定计数器循环；新一代执行器（Model Runner V2）采用上游 `--enable-eplb` 配合昇腾 `AscendEPLBController` 的 STAIR 阶梯渐进控制（在 `v0.32.0rc` 转为默认执行器、保留 `worker/v1` 回退，并自 `v0.34.0` 物理删除一代执行器与旧 `eplb/` 后成为唯一运行时路线）。**

先看一代执行器最直观的三段计数器节拍（每轮走完计数清零重启）：

1. **数（热度收集段，`expert_heat_collection_interval` 默认 `600` 步）。** 每一步每层在热度收集状态开启时，累加本卡各专家收到的配对数（通过 `eplb_heat_collection_stage` 按 `all / prefill / decode` 筛选采集阶段，并可配 `expert_map_path` / `expert_map_record_path` 读写一代静态/录制映射）。走到第 `599` 步末，全体卡执行一次 [All-Gather（全收集）](collective-communication.md#all-gather) 拼齐各卡热度表，交给后台规划进程。
2. **算（后台规划段，`algorithm_execution_interval` 默认 `50` 步）。** 规划在独立的 CPU 子进程里运行（由 `eplb_policy_type` 选策略：`0 RandomLoadBalance` 仅作测试、`1 Default`、`2 SwiftBalanceEplb` 默认、`3 FlashLB`），主进程照常服务推理。走到第 `649` 步（满 `50` 步末）时主进程一次取回全部层的新摆法；若后台尚未算完，主进程会在此处短暂阻塞等待，确认拿到方案后再从第 `650` 步进入迁移段。
3. **搬（逐层迁移段，每步 `1` 层共 $L$ 步）。** 每步处理一层 MoE 的迁移清单：步初各卡通过独立的 `dynamic_eplb` 集合通信组发起异步卡间收发，把收到的权重先放进接收区缓冲，尝试与本步前向计算重叠；步末等待传输落定后，依次更新该层 `expert_map / log2phy` 两张表并把接收区权重拷贝进目标槽位（两步均在当前步末边界完成，下一次前向不可见任何中间态）。

以一个 `4` 层 MoE 示意模型按默认参数计算一轮总步数：

$$T_{\text{cycle}} = 600_{\text{数}} + 50_{\text{算}} + 4_{\text{搬}} = 654\text{ 步}$$

| 阶段（示意：4 层 MoE，一代执行器默认参数） | 计数器区间 | 步数 |
| --- | --- | --- |
| 数（热度收集段） | 第 `0` 到 `599` 步 | **600 步** |
| 算（CPU 子进程后台规划段） | 第 `600` 到 `649` 步 | **50 步** |
| 搬（逐层异步迁移，每步 1 层） | 第 `650` 到 `653` 步 | **4 步** |
| 一轮合计 | $600 + 50 + 4$ | **654 步** |

一代短周期三段循环一旦遇上大跨度重排，步末等待权重传完容易拉出明显的推理尾时延毛刺。因此 **`v0.30.0` 新一代执行器（Model Runner V2）引入了全新的 STAIR 控面**（在 `v0.32.0rc` 切为默认执行器且仅留 `worker/v1` 回退，自 `v0.34.0` 物理删除 `worker/v1/` 与旧 `vllm_ascend/eplb/` 后成为全站唯一路线）：

- **长滑动窗口与阶梯渐进重排（STAIR）**：由上游 `--enable-eplb` 与 `AscendEPLBController` 驱动（`v0.30.0` 启用 MRv2 须显式导出 `VLLM_USE_V2_MODEL_RUNNER=1`），平台补丁将默认策略切为 **`stair`**（默认滑窗 `window_size = 1000`、重排间隔 `step_interval = 3000`、异步重叠 `use_async = true`；设 `use_async = false` 会告警并强制改回 `true`）。它用更长窗口滤除瞬时抖动，并通过双门滞回与单轮搬运限额渐进迁移权重（详细旋钮见 [`stair_config`](../params/stair-config-cca9e594a052.md)）；同时支持 `load_collection_phase` 按步过滤采集阶段（批次内只要含预填充就整步归为 `prefill`，不做逐 token 分开统计），默认关闭 `log_balancedness` 以免引入额外统计通信开销（仅排查时临时开启），且投机推理的草稿模型不会随目标模型自动注册。
- **全组一致性通信协商（HIXL / Gloo）**：未显式指定搬运后端（`communicator`）时，初始化阶段全体 rank 协商是否都具备昇腾直连传输库 **HIXL**（Huawei Xfer Library，高速数据面直连传输库）的相同绑定。全组齐备时走 HIXL 高速直连搬运专家权重；只要任意一张卡不可用或绑定不一致，全组自动安全回退到 CPU 通信通道 **Gloo**，并把未显式指定的 STAIR 单轮搬运限额自动收紧为 `1`，防止慢速搬运阻塞推理。若用户手动指定了 `communicator`，则跳过自动协商直接按指定后端执行。
- **`v0.34.0+` 与 `main` EPLB v2 的动/静双模式闭环**：自 `v0.34.0` 起，昇腾在 `additional_config.eplb_config` 下新增 [`mode`](../params/mode-11ac6282423a.md)（`"dynamic"` 默认 / `"static"`）与 [`expert_placement_path`](../params/expert-placement-path-0a04e2307bf9.md)（全局 Rank 0 宿主机 `.json` 路径），打通两阶段落地：先在真实业务流量上用 `mode="dynamic"` 配 `expert_placement_path` 跑满至少两轮重排间隔，系统会在全局 Rank 0 自动原子导出全模型峰均比严格最低的最优摆放快照；再在线上稳定集群切至 `mode="static"`（仍须传 `--enable-eplb`），加载权重阶段直接由 Rank 0 广播并按快照落位，跳过运行期通信器、暂存缓冲与在线搬运抖动（`load_collection_phase` 与 `stair_config` 在静态模式下静默忽略，仅 `log_balancedness=true` 时做只读观测）。

```wiki-diagram
file: eplb-fig-mrv1-vs-mrv2-stair
```

## 代价：多占的显存、搬运和等待

**EPLB 不是免费午餐：冗余副本和接收区会常驻占用显存，权重搬运会与专家派发争夺链路带宽，规划依据的是上一窗口的历史热度，热点切换过快时就会追不上。**

**常驻显存两项。** 第一项是冗余副本：每张卡、每一层 MoE 多出「冗余数 ÷ EP 卡数」个物理槽位。第二项是接收区缓冲（一代动态轨常驻，新一代动态轨按搬运后端配置暂存区，静态模式零暂存区）：一代按首个已登记 MoE 层的本卡槽位数开出一套接收空位，量化类型与融合通信开关组合相同且形状一致的层共用这一套缓冲，不搬运时也一直占着显存；即便不配冗余副本、只做冷热换位，接收区仍要预留。以每专家 `10 MiB`、`4` 层 MoE、`2` 张卡、`2` 个冗余副本为例（示意）：

$$M_{\text{extra}} = (4 \times 1 \times 10)_{\text{副本}} + (3 \times 10)_{\text{接收区}} = 40 + 30 = 70\text{ MiB}$$

| 额外显存项（示意：每专家 10 MiB，4 层，2 卡，每卡多 1 槽） | 算式 | 每卡占用 |
| --- | --- | --- |
| 冗余副本常驻显存 | $4\text{ 层} \times 1\text{ 个} \times 10\text{ MiB}$ | **40 MiB** |
| 接收区缓冲（每卡 3 槽共用一套） | $3\text{ 个槽位} \times 10\text{ MiB}$ | **30 MiB** |
| 每卡合计 | $40 + 30$ | **70 MiB** |

落到标准教学标尺 **`Qwen3-30B-A3B`**（`48` 层 MoE，每层 `128` 个路由专家）部署在单机 `8` 卡 `EP = 8` 上（物理卡位与机内高速互联可对照[8 卡服务器主板 3D 拆解](#/hardware?level=2)）：对照 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)，BF16 全部路由专家总权重为 `54.000 GiB`（单个路由专家约 `9.00 MiB`），静态均分到 `EP = 8` 时每卡持 $128 \div 8 = 16$ 个专家（`6.750 GiB` 路由权重，叠非专家后单卡共 `7.52 GiB`）。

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

此外，在支持非零 `num_redundant_experts` 且允许容错缩容的集群（如 Atlas A3；Atlas A2 冗余固定为 `0`，Ascend 950 当前暂不支持容错缩容）上，EPLB 预留的冗余副本槽位构成**单卡故障后 MoE 降级续服的必要物理前提**（并非充分条件）：平时副本用于分摊热点，一旦某张 NPU 故障掉线，在满足槽位守恒 $(W-f)S \ge E_{\text{log}}$、且同时通过 `npu_worker_sentinel.py` 的全套运行门禁（`PCP = 1`、全程锁定常规 `MC2`［`enable_fused_mc2 = 0` 且非 `hierarchy`，要求 `npu_moe_distribute_dispatch_v2`］或已完成对称缓冲热身的 `MegaMoe`、具备权重重装能力，并经空批同步与存活引擎确认）后，系统方可重排映射表、置位失效掩码并绕过坏卡降级续服。完整反例核算（`128` 物理槽 vs `112` 逻辑专家）与 KV cache 显存硬件错误（UCE）的隔离边界，见专题页 [一张卡坏了，MoE 为什么还能继续服务？](moe-fault-recovery.md)。

## 三套可直接照抄的 EPLB 部署配方

下面给出三类最典型的昇腾部署命令（单围栏单条 `vllm serve`、无行尾注释，复制即跑）。切记：**Atlas A2 不支持冗余专家，`num_redundant_experts` 必须设为 `0`**；非零 `num_redundant_experts` 仅适用于 Atlas A3 或昇腾 950，且必须满足 `(逻辑专家数 + 冗余数) % EP == 0`。

**配方 A：`v0.30.0` 主基线 · Atlas A2 动态纯换位均衡（`num_redundant_experts = 0`，MRv2 + STAIR）**

```bash
export VLLM_USE_V2_MODEL_RUNNER=1
unset DYNAMIC_EPLB
unset EXPERT_MAP_RECORD
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --quantization ascend \
    --tensor-parallel-size 8 \
    --enable-expert-parallel \
    --enable-eplb \
    --eplb-config '{"num_redundant_experts":0,"window_size":1000,"step_interval":3000}'
```

- **为什么这样配**：`v0.30.0` 开启新一代 MRv2 STAIR 控面须显式导出 `VLLM_USE_V2_MODEL_RUNNER=1` 并清掉一代环境变量 `DYNAMIC_EPLB` / `EXPERT_MAP_RECORD`（混用会启动报错）；Atlas A2 固定 `num_redundant_experts: 0` 仅做冷热换位，不占额外冗余显存，生产保持 `window_size=1000` / `step_interval=3000` 与默认 `log_balancedness=false`（升级至 `v0.32.0rc+` 后 MRv2 已默认启用，`v0.34.0+` 无需再设该环境变量）。

**配方 B：Atlas A3 / 昇腾 950 · 含冗余副本动态均衡（`EP = 8` 配 `num_redundant_experts = 8`）**

```bash
export VLLM_USE_V2_MODEL_RUNNER=1
unset DYNAMIC_EPLB
unset EXPERT_MAP_RECORD
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --quantization ascend \
    --tensor-parallel-size 8 \
    --enable-expert-parallel \
    --enable-eplb \
    --eplb-config '{"num_redundant_experts":8,"window_size":1000,"step_interval":3000}' \
    --additional-config '{"eplb_config":{"load_collection_phase":"decode"}}'
```

- **为什么这样配**：仅限支持冗余专家的 Atlas A3 或昇腾 950（Atlas A2 严禁照抄非零冗余数）；`Qwen3-30B-A3B` 有 `128` 个路由专家，配 `8` 个冗余副本满足 `(128 + 8) % 8 == 0`，每卡每层增配 `1` 个热专家槽位；若部署在解码（D）节点，通过 `load_collection_phase: "decode"` 只按解码步采集热度，避免预填充流量干扰统计。在 `v0.34.0+` 中，还可在 `additional_config.eplb_config` 追加 [`expert_placement_path`](../params/expert-placement-path-0a04e2307bf9.md)（例如 `"/data/eplb/placement.json"`），跑满至少两轮重排间隔后由全局 Rank 0 自动导出全模型峰均比最低的最优快照。

**配方 C：`v0.34.0+` / `main` EPLB v2 · 静态快照零迁移落位（[`mode="static"`](../params/mode-11ac6282423a.md)）**

```bash
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --quantization ascend \
    --tensor-parallel-size 8 \
    --enable-expert-parallel \
    --enable-eplb \
    --eplb-config '{"num_redundant_experts":0}' \
    --additional-config '{"eplb_config":{"mode":"static","expert_placement_path":"/data/eplb/placement.json"}}'
```

- **为什么这样配**：用于 `v0.34.0+` 与 `main` 的线上稳态集群（`v0.30.0` / `v0.32.0rc` 尚无 `mode` 与 `expert_placement_path` 字段）：仍必须传 `--enable-eplb` 开启映射表与槽位分配，但跳过运行期通信器、暂存缓冲与在线迁移抖动。示例按 Atlas A2 保持 `num_redundant_experts: 0`；若在 Atlas A3 / 950 上导入含冗余副本的快照，须保证 `num_redundant_experts`、EP 规模及模型 MoE 层数与快照完全一致，且使用 `auto` / `safetensors` / `pt` 常规加载格式。

## 重新放置专家会改变输出吗

EP 决定初始分布，EPLB 默认关闭。训练期的均衡偏置在推理时固定，线上某类问题突然增多后，仍可能产生热点。启用 EPLB 后，迁移按层异步提交，步末换表或后台规划迟到时可能需要等待。冗余副本使用相同权重，MRV1 使用 `log2phy`。MRV2 则查 1024 行的周期表，以 `(token 行号 % 1024 + EP rank + 逻辑专家编号) % 副本数` 选取副本。两者的逻辑专家数与路由器的选择保持不变。

仓库正确性用例比较了开关前后的贪心输出，结果逐字一致。浮点累加顺序或批次改变仍可能带来尾数偏差。压测专用的[强制均衡](../params/enable-force-eplb-b7ec3661121f.md)会改成轮询路由，不能用于精度验证或与动态 EPLB 同开。

## 启用专家重排的条件

| 场景 / 常见坑点 | `v0.30.0` 主基线及跨版约束 | 失败表现与工程处置 |
| --- | --- | --- |
| **在 Atlas A2 上配置非零冗余专家或槽位无法整除** | 官方明确 **Atlas A2 不支持冗余专家**（仅 Atlas A3 / 昇腾 950 支持）；且须满足 `(逻辑专家数 + 冗余数) % EP == 0`，未开 `--enable-eplb` 却设非零冗余或未开 `--enable-expert-parallel` 均会报错 | A2 必须保持 `num_redundant_experts = 0`；违反整除或依赖抛 `(n_expert + n_redundant) % ep_size must be 0`、`EPLB must used in expert parallelism.`、`num_redundant_experts is set to ... but EPLB is not enabled.` |
| **一代与新一代开关混用，或一代漏设环境变量** | `v0.30.0` 一代执行器要求同时设 `DYNAMIC_EPLB=true` 与 `eplb_config.dynamic_eplb=true`；新一代须设 `VLLM_USE_V2_MODEL_RUNNER=1` + `--enable-eplb` 且禁止混入一代环境变量；`v0.34.0+` 已物理删除一代执行器与旧 `eplb/` | 漏设抛 `The environment variable DYNAMIC_EPLB or EXPERT_MAP_RECORD of the EPLB must be set to true.`，混用直接启动报错；推荐统一迁至 `--enable-eplb` + STAIR |
| **与压测开关 `enable_force_eplb` 或弹性 EP 同开，或非法 `load_collection_phase`** | MoE 下 `enable_force_eplb` 禁与 `dynamic_eplb` 同开；`load_collection_phase` 仅允许 `all / prefill / decode`；昇腾不支持弹性 EP（`enable_elastic_ep`）与同步 EPLB（`use_async=false` 会告警强改 `true`） | 启动抛 `enable_force_eplb cannot be mixed with dynamic_eplb.` 或 `load_collection_phase must be one of ["all", "prefill", "decode"]`；生产严禁开启 `enable_force_eplb` |
| **`v0.34.0+` 静态模式踩加载格式、路径或跨节点文件坑** | [`mode="static"`](../params/mode-11ac6282423a.md) 必填 `.json` 路径 [`expert_placement_path`](../params/expert-placement-path-0a04e2307bf9.md) 与 `--enable-eplb`，仅全局 Rank 0 读盘；禁用 `sharded_state` / `runai_streamer_sharded` / `tensorizer` / `ipc_cache` / `bigtensorloader` | 漏路径或用禁用格式启动抛 `ValueError`；动态导出未跑满两轮重排不会写盘；静态导入前确保快照位于 Rank 0 可访问路径且拓扑一致 |
| **HIXL 跨卡绑定不一致或生产误留 `log_balancedness=true`** | 未显式设 `communicator` 时做全组 HIXL 协商，任一卡不齐即全组回退 CPU Gloo 并把未设 STAIR 搬运限额压到 `1`；`log_balancedness=true` 会引入额外统计通信开销 | 查日志确认 HIXL 命中情况，切勿盲目硬指定 `communicator` 绕过安全回退；生产保持 `log_balancedness=false` |
| **量化格式不支持或 `W4A8 MXFP` / `FP8` 跨版分歧** | 支持 `BF16 / FP16`、`W8A8`（含动态）、`W4A8` 与 950 `W4A4/W8A8 MXFP`；显式拒绝 `W4A16` / `W4A16 MXFP`（`supports_eplb = False`）；`W4A8 MXFP` 在 `v0.32.0rc / v0.34.0` 文档拒启、至 `main` 恢复支持（NZ 权重 + ND scale），`main` 另明确拒绝分块 `FP8` | 生产优先选用完成回归验证的 `W8A8` / `BF16`；不支持的格式启动期即报 `EPLB is not supported ...` |
| **小批次、短输入或过多每 die 专家数盲目开启动态重排** | 官方不建议在输入 `< 1,024` token 的 P 节点、每卡 `< 128` token 或每 die `> 8` 专家（950DT 为 `> 16`）的 D 节点开启；且要求 `>= 10 Gbps` 网络与容器挂载 `/dev/shm` | 先用线上真实流量核对峰均比与压测净收益，确认专家计算拖尾为主瓶颈后再开启 |

## 对照源码

### 源码位置

以下列出 `v0.30.0` 主基线（`vllm@ced6857a` + `vllm-ascend@c09d3e20`）的核心源码与文档落点；`v0.30.0 / v0.32.0rc / v0.34.0 / main` 四版本演进矩阵（含一代退场、`v0.34.0+` 动/静双模式与 `main` `W4A8 MXFP` / `FP8` 变化）见上方版本切片：

- **配置校验、一代开关互斥与上游参数**：昇腾 `StairConfig` / `EplbConfig` 校验与 `enable_force_eplb` 互斥位于 `ascend_config.py`[C1]（互斥报错见来源 2）；平台启动守卫（一代/新一代环境变量与配置键混用拦截、`communicator` 白名单、弹性 EP 禁用与 `use_async=false` 强改 `true`）位于 `platform.py`[C20]；上游 `EPLBConfig` 默认值（`window_size=1000`、`step_interval=3000`、`num_redundant_experts=0`、`log_balancedness=False`、`use_async=True`）及 `--enable-eplb` / `num_redundant_experts` 启动校验位于 `vllm/config/parallel.py`[C14][C15]。
- **新一代 MRv2 控面与平台补丁**：`AscendEPLBController`、`load_collection_phase` 过滤与草稿模型隔离位于 `worker/v2/eplb.py`[C3]；默认策略切 `stair`、HIXL/Gloo 全组协商及未设限额压为 `1` 位于 `patch_eplb.py`[C4]（限额收紧见来源 5）。
- **一代执行器动态轨与量化守卫**：起始摆法、`expert_map` / `log2phy` 生成与整除校验位于 `eplb_utils.py`[C6]；一代 `600 / 50 / L` 三段计数器、独立 CPU 规划子进程与异步卡间搬运分别位于 `eplb_updator.py`[C7]、`eplb_worker.py`[C8] 与 `eplb_device_transfer_loader.py`[C9]（接收区缓冲、`dynamic_eplb` 通信组与一代执行器接线见来源 10–12）；`W4A16` 声明 `supports_eplb = False` 见 `w4a16.py`[C13]。
- **MRV2 的副本选择与 STAIR 拓扑决胜**：副本周期表构造与查询见 `ops/fused_moe/eplb.py` 与 `ops/triton/eplb.py`[C21][C22]；`v0.30.0` 起已内置的 STAIR 策略每节点迁移限额及 `cross_node_migrations` / `same_node_remote_migrations` 拓扑平局决胜见 `distributed/eplb/policy/stair.py`[C23][C24]（`main` 延续该逻辑）。
- **官方文档与实测/推导边界**：不建议开启工况（`< 1,024` / `> 8` / `< 128`）、Atlas A2 禁冗余专家与量化矩阵见 `expert_parallelism_load_balancer.md` 前段[S16]，MRv2 参数表与 `VLLM_USE_V2_MODEL_RUNNER=1` 示例见中段[S17]，`>= 10 Gbps`、`/dev/shm` 与监控日志关键字见末段[S18]。`Qwen3-30B-A3B` 在 `EP=4 → EP=8` 路由权重减半（`14.27 → 7.52 GiB`，单专家约 `9.00 MiB`）采自 `Ascend 910B3` 真机快照[M19]；2 卡 4 专家峰均比（`1.6 → 1.0 / 1.4 → 1.2`）、4 层 `70 MiB` 示意显存及 A3/950 `EP=8` 下 `8` 冗余专家多占 `432 MiB`/卡均为基于代码公式的静态推导[D]。待核：线上真实业务流量下不同 `stair_config` 参数及动/静模式对端到端 P99 TPOT 尾时延的实机压测对照[I]。
