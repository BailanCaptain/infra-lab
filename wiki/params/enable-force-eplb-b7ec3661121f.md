---
id: enable-force-eplb-b7ec3661121f
title: enable_force_eplb
type: param
summary: >-
  enable_force_eplb 默认关闭。开启后用确定的轮转编号代替路由器选出的专家，保留原门控权重。仅用于压测通信与吞吐上限，模型输出不再可信。
origin: seed
aliases:
  - 强制 EPLB
  - 强制专家均衡路由
  - force_eplb
  - 轮转 topk_ids
  - additional_config.enable_force_eplb
chapters:
  - '14'
verified: [releases/v0.34.0]
evidence: C
updated: '2026-12-29'
legacyAnchors:
  一句话: 它改变什么为什么只是压测夹具
  为什么存在: 轮转表怎么算何时建表与缓存
  开了的代价: 代价、互斥与形状边界
  代价互斥边界与放到-glm-双机: 代价、互斥与形状边界
relations:
  - to: eplb
    kind: conflicts-with
    note: 真实 EPLB 只换专家摆在哪张卡，本键换的是路由结果本身；开启时会覆盖 log2phy 映射并使精度失效
  - to: expert-parallel
    kind: builds-on
    note: 轮转表按 ep_size / ep_rank 算，单张表的目标卡槽位数最多差 1；多张表合计是否均分还要核输入和专家摆放
  - to: acl-graph
    kind: builds-on
    note: 图捕获与动态执行都要核对输入形状，轮转表按词元数、设备和数据类型等按需缓存
  - to: ascend-config-system
    kind: builds-on
    note: 它是 AscendConfig 的顶层 bool 字段，启动告警与互斥校验跑在 derive_and_validate 而不是字段类型校验里
  - to: collective-communication
    kind: builds-on
    note: 强制轮转路由用于构造均匀专家负载、压测 MC2 通信，其用途建立在 MC2 dispatch/combine 的派发与返回机制之上
contradicts: []
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L684'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L829-L836'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/force_eplb.py#L22-L112'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/routed_experts.py#L513-L556'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_utils.py#L321-L332'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/expert_transfer/expert_offload_config.py#L120-L122'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/routed_experts.py#L610-L649'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1269-L1347'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/router/fused_topk_router.py#L191-L201'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/router/fused_topk_router.py#L308-L323'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L56'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它改变什么，为什么只是压测夹具？

以混合专家（MoE）层为例。假设路由器选中专家 2 和 5，权重分别为 0.8 和 0.2。若轮转表给出 6 和 3，实际参与加权的就是专家 6 和 3。即使每张卡分到的工作量相同，模型也已经算错了。

真正的 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 调整专家在各卡的摆放，仍让词元访问原来选中的专家。用 `--enable-eplb` 评测动态重排或静态摆放前，务必关闭强制轮转。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `additional_config["enable_force_eplb"]`，布尔值，默认 `false` | 启动时开启会打印精度失效告警，不能用于生产或精度评测 |
| 替换对象 | 覆写 `topk_ids` 整张表，保留 `topk_weights` | 连 `mix_placement` 追加的共享专家列也会被改写 |
| 分支顺序 | 优先于 `enable_force_load_balance` | 即使探测阶段请求随机均衡，也会先走轮转分支 |
| 专家编号 | 范围为 `0..num_logical_experts-1` | 不保留路由器给出的副本映射，也不能保证覆盖冗余槽位 |
| 硬约束 | 与专家卸载互斥，逻辑专家数须能被 EP 组大小整除 | 前者在卸载校验时报错，后者在首次建表时报错 |

下面的示例用于观察MoE 层的跨卡分发。要测 MC2 通信带宽，还需确认实际选中的通信路径。示例未经 NPU 实测。

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --additional-config '{"enable_force_eplb": true}'
```

```wiki-diagram
file: param-enable-force-eplb-round-robin
```

## 轮转表怎么算，何时建表与缓存？

不同模型与输入提示会产生悬殊的专家热度分布，最忙的卡会拖慢整次 MoE 通信与计算。`enable_force_eplb` 通过 `_build_round_robin_topk` 为每个词元的每次专家选择分配一个槽位。令 `ep_size` 为专家并行组的卡数，`ep_rank` 为发出请求的卡在组内的编号，轮转表按下式生成。

```python
experts_per_rank = num_logical_experts // ep_size
expanded_offset  = num_tokens * top_k * ep_rank + ep_rank
cursor = arange(num_tokens * top_k) + expanded_offset
col = cursor % ep_size                                  # 落到哪张卡
row = (cursor // ep_size) % experts_per_rank            # 卡内第几个专家
expert_ids = row + col * experts_per_rank
```

`col` 逐槽位轮换 EP rank，`row` 在卡内轮换专家，可以直接按槽位核算分布。

- **单表均匀边界**：任意连续 `ep_size` 个槽位正好每张卡各 1 个，任意连续 `num_logical_experts` 个槽位正好每个专家各 1 个。在每卡连续存放一段逻辑专家编号的前提下，只要 `num_tokens × top_k` 是 `ep_size` 的倍数，各目标卡槽位严格相等；各专家之间最多差 1，且当槽位总数是专家数的倍数时各专家恰好相等。
- **单表手算例（示意）**：8 专家、`ep_size=2`、`ep_rank=1`、2 个词元、`top_k=2` 时，4 个槽位排成 `[[6, 3], [7, 0]]`。同一词元的两个槽位落在不同 rank，rank 0 收到专家 3、0，rank 1 收到专家 6、7，每卡各 2 个，其余 4 个专家为 0。

**偏移量不保证不同 rank 的表互异，也不保证跨 rank 合计均匀。** 示意 8 专家、EP4，每个发出 rank 各有 1 个词元、`top_k=3`：四个起点分别为 0、4、8、12，按专家数取模后 rank 0 与 2 均为 `[0, 2, 4]`，rank 1 与 3 均为 `[1, 3, 5]`。在每卡连续放 2 个专家的布局下，四个目标卡合计收到 `[4, 4, 4, 0]` 个槽位——单张表各卡最多差 1 仍成立，但多张表累加后偏差会叠加（见上图右栏）。

通信实现对象按 `(num_tokens, top_k, num_logical_experts, ep_size, ep_rank, dtype, device)` 缓存轮转表。首次遇到某个组合才建表。动态执行时，同一设备上不同的词元行数会分别占用缓存。若前向上下文没有 `moe_comm_method`，取表函数会返回 `None`。

## 代价、互斥与形状边界

- **先查启动日志。** 专家卸载会拒绝强制轮转。MRV2 的 `EplbConfig` 选择动态或静态策略，`--enable-eplb` 本身不会替你关掉压测开关。若两者同时开启，负载记录也会收到替换后的编号。
- **再查输入形状。** 词元数、每个词元选取的专家数 `top_k` 和 EP 组大小都须为正。逻辑专家数优先取配置值，缺失时从总数扣除冗余与共享专家。通过整除检查后仍要按实际布局汇总各个发出 rank 的槽位数。

## 对照源码

- `AscendConfig.enable_force_eplb` [C1] 与启动告警 [C2]。对照专家卸载的拒绝条件 [C6] 和平台的 EPLB 校验 [C8]。
- `force_eplb.py` 的取表、形状检查与轮转公式 [C3] 给出两组示意结果 [D]。逻辑专家计数见 [C5]。
- 路由器可使用专家副本映射表 [C9][C10]。`_select_experts` 在路由返回后追加共享列、替换编号 [C4]，后续计算与负载记录使用该结果 [C7]。官方文档也将此开关限定在分析与压测场景 [S11]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["enable_force_eplb"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:684` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_force_eplb` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
