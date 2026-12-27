---
id: enable-force-eplb-b7ec3661121f
title: enable_force_eplb
type: param
summary: >-
  压测与性能上限分析专用开关：开启后丢弃 MoE 路由器算出的真实 topk_ids，改为按 ep_size / ep_rank 确定的轮转专家编号，保留原 topk_weights（模型精度完全失效，严禁用于生产或精度评测）。默认 false，四版本窗口均支持，v0.34.0 起移除旧 dynamic_eplb 互斥并新增 expert offload 互斥检查。
origin: seed
aliases:
  - 强制 EPLB
  - 强制专家均衡路由
  - force_eplb
  - 轮转 topk_ids
  - additional_config.enable_force_eplb
chapters:
  - '14'
verified:
  - releases/v0.30.0
evidence: C
updated: '2026-12-02'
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
    note: v0.30.0 / v0.32.0rc 的 MRv1 路径在非捕获 dummy run 预建 capture size 对应表；v0.34.0+ 改为首次命中时按需建表缓存
  - to: ascend-config-system
    kind: builds-on
    note: 它是 AscendConfig 的顶层 bool 字段，启动告警与互斥校验跑在 derive_and_validate 而不是字段类型校验里
  - to: collective-communication
    kind: builds-on
    note: 强制轮转路由用于构造均匀专家负载、压测 MC2 通信，其用途建立在 MC2 dispatch/combine 的派发与返回机制之上
contradicts: []
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L580'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L690-L696'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/force_eplb.py#L24-L144'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/routed_experts.py#L670-L691'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L4267-L4269'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它改变什么，为什么只是压测夹具？

`enable_force_eplb` 是 `additional_config` 顶层的布尔压测开关（默认 `false`）：**开启后会强行替换 MoE（混合专家）路由编号、直接破坏模型输出，因此只用于通信与吞吐上限压测，做真实 [EPLB（专家并行负载均衡）](../concepts/eplb.md) 效果验证、精度评测或线上生产服务时必须关闭。**

它与真实 EPLB 改动的对象完全不同：

- **真实 EPLB**：只调整专家权重摆放在哪张卡上，路由器选出的专家与数学计算结果保持等价。
- **`enable_force_eplb`**：在每次 MoE 前向路由返回前，丢弃路由器算出的真实 `topk_ids`（每个词元选中的专家编号），替换成按 `ep_size`（专家并行卡数）与 `ep_rank`（当前卡在专家并行组中的编号）纯算术生成的轮转专家编号；与此同时，原始 `topk_weights`（各选中专家的门控权重）原封不动保留。

拿真实门控权重去加权一组强行指定的专家输出，模型回答会彻底失真，压测所得吞吐也不能与真实路由下的热点负载数字混用。它仅适合构造可重复的人造路由来压测 **MC2**（昇腾将矩阵乘与跨卡集合通信融合执行的算子路径）带宽，或估算消除专家偏斜后的吞吐上界（以下以 `Qwen/Qwen3-30B-A3B` 展示压测配置形式，本工作区无 NPU 实机执行验证）：

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --additional-config '{"enable_force_eplb": true}'
```

```wiki-diagram
file: param-enable-force-eplb-round-robin
```

## 事实表

压测前按以下核心维度核对本开关的配置入口、生效优先级与硬约束：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口与默认 | `additional_config["enable_force_eplb"]`（`bool = False`） | 只有开关两档、无强度可调；四版本窗口均支持，拼错顶层键名会被严格配置校验拦截（检测到 `vllm_omni` 时告警过滤） |
| 替换对象 | 仅整表替换 `topk_ids`，`topk_weights` 不变（含 `mix_placement` 追加的共享专家列） | 门控权重与专家编号彻底脱钩，输出无意义，严禁用于生产或精度评测 |
| 生效时机与优先级 | 每次 MoE 前向均生效；排在显存探测 `enable_force_load_balance`（`elif`）之前 | 连 profile / dummy run 原有的随机均衡也会被覆盖；当前前向无通信方法对象时返回 `None` |
| 与 EPLB 摆放关系 | 先完成 `log2phy`（逻辑专家到物理槽位）映射，随后整表覆盖为 `0..num_logical_experts-1` 轮转编号 | 不保留物理映射结果，也不适配静态摆放或冗余专家槽位 |
| 互斥与形状硬约束 | `v0.30.0` / `v0.32.0rc` 仅对旧 `eplb_config.dynamic_eplb` [v0.34+ 已移除]（MoE 模型）抛 `ValueError`；`v0.34.0+` 移除了该检查并新增与 expert offload 的互斥；始终要求 `num_logical_experts % ep_size == 0` | **四版本均不拦截 MRv2 `--enable-eplb`**——做真实 EPLB 或精度测试时必须手动关闭本键；逻辑专家数不能被 `ep_size` 整除时建表报错 |

## 轮转表怎么算，何时建表与缓存？

不同模型与输入提示会产生悬殊的专家热度分布，最忙的卡会拖慢整次 MoE 通信与计算。`enable_force_eplb` 通过 `_build_round_robin_topk` 生成只与形状和卡编号相关的确定性路由表：

```python
experts_per_rank = num_logical_experts // ep_size
expanded_offset  = num_tokens * top_k * ep_rank + ep_rank
cursor = arange(num_tokens * top_k) + expanded_offset
col = cursor % ep_size                                  # 落到哪张卡
row = (cursor // ep_size) % experts_per_rank            # 卡内第几个专家
expert_ids = row + col * experts_per_rank
```

`col` 逐槽位轮换 EP rank，`row` 在卡内轮换专家，单张表内具备两条确定性质：

- **单表均匀边界**：任意连续 `ep_size` 个槽位正好每张卡各 1 个，任意连续 `num_logical_experts` 个槽位正好每个专家各 1 个。在每卡连续存放一段逻辑专家编号的前提下，只要 `num_tokens × top_k` 是 `ep_size` 的倍数，各目标卡槽位严格相等；各专家之间最多差 1，且当槽位总数是专家数的倍数时各专家恰好相等。
- **单表手算例（示意）**：8 专家、`ep_size=2`、`ep_rank=1`、2 个词元、`top_k=2` 时，4 个槽位排成 `[[6, 3], [7, 0]]`。同一词元的两个槽位落在不同 rank，rank 0 收到专家 3、0，rank 1 收到专家 6、7，每卡各 2 个，其余 4 个专家为 0。

**偏移量不保证不同 rank 的表互异，也不保证跨 rank 合计均匀。** 示意 8 专家、EP4，每个发出 rank 各有 1 个词元、`top_k=3`：四个起点分别为 0、4、8、12，按专家数取模后 rank 0 与 2 均为 `[0, 2, 4]`，rank 1 与 3 均为 `[1, 3, 5]`。在每卡连续放 2 个专家的布局下，四个目标卡合计收到 `[4, 4, 4, 0]` 个槽位——单张表各卡最多差 1 仍成立，但多张表累加后偏差会叠加（见上图右栏）。

**逻辑专家数读取、覆盖时机与缓存键**：

- **逻辑专家数与覆盖点**：优先读取配置字段，缺失时再由总数扣除冗余和共享专家推得。`_select_experts` 做完 `log2phy` 物理映射（以及 `mix_placement` 追加共享专家列）后直接整表覆盖；若本次前向不存在 `moe_comm_method`（MoE 通信实现对象），策略函数返回 `None`。
- **缓存粒度与预建路径**：轮转表按完整键 `(num_tokens, top_k, num_logical_experts, ep_size, ep_rank, dtype, device)` 缓存在通信方法对象上。形状固定时只算一次；eager（逐算子动态执行）模式下每种新的 `num_tokens` 都会多存一张表。在 `v0.30.0` 基线的 MRv1 路径下，非捕获 `_dummy_run` 会对 MoE 模型调用 `build_force_eplb_topk`，按全部 `cudagraph_capture_sizes`（空时用 `max_num_tokens`）× `{int32, int64}` 预建表以减少 **ACL Graph**（昇腾静态计算图录播）捕获期未命中；到 `v0.34.0` 与 `main` 随 MRv1 一并删去 `build_force_eplb_topk`，统一改为首次命中对应缓存键时按需建表缓存。

## 代价、互斥与形状边界

- **模型精度完全失效，真实测试前必须关闭**：替换专家 ID 而保留原门控权重会彻底改变模型输出，且抹除真实专家热度。`v0.30.0` 在配置派生与路由替换处均不打印精度警告，`v0.32.0rc` 起在 `derive_and_validate` 主动打印精度失效与禁用于生产告警；无论跑真实 EPLB、精度基准还是线上流量，都必须显式关闭 `enable_force_eplb`。
- **互斥校验演进与 MRv2 盲区**：
  - `v0.30.0` / `v0.32.0rc` 中，`derive_and_validate` 的硬互斥只读取旧 MRv1 字段 `additional_config.eplb_config.dynamic_eplb` [v0.34+ 已移除]（且要求 `model_config` 非空、`is_moe` 为真），与平台层按 `--enable-eplb` 检查权重卸载和弹性 EP 分属两道校验；
  - `v0.34.0` / `main` 移除 `dynamic_eplb` 后，旧互斥检查一并删除，并在专家卸载校验（`expert_offload_config.py`）中新增对 `enable_force_eplb` 的互斥拦截；
  - **在全部四个版本中，MRv2 下同时传 `--enable-eplb` 与 `enable_force_eplb: true` 都不会启动报错**，却会让强制轮转直接覆盖 `log2phy` 映射并污染动态重排与模型输出，切勿指望启动校验兜底。静态摆放与冗余专家同样不被拦截，而轮转编号只覆盖 `0..num_logical_experts-1`，不保证均匀命中冗余槽位。
- **建表形状约束**：建表时校验 `num_tokens > 0`、`top_k > 0`、`ep_size > 0` 以及**逻辑专家数必须能被 EP 规模整除（`num_logical_experts % ep_size == 0`）**。`v0.30.0` / `v0.32.0rc` 的 MRv1 路径在非捕获预热期即会触发该检查，MRv2 与 `v0.34.0+` 则在首次按需建表时触发；通过整除检查仅满足建表前提，跨发出 rank 累加后的目标卡负载仍须按实际输入行数核对。

## 对照源码

- **字段声明、互斥校验与前向消费（`v0.30.0` 基线）**：`AscendConfig.enable_force_eplb` 声明见 `ascend_config.py#L580` [C1]，`derive_and_validate` 四条件互斥（针对旧 `dynamic_eplb`）见 `ascend_config.py#L690-L696` [C2][!]；`routed_experts.py#L670-L691` 先于 `enable_force_load_balance` 调用 `get_force_eplb_topk` 并覆盖 `mix_placement` 追加列 [C4][!]；MRv1 非捕获 `_dummy_run` 预建见 `model_runner_v1.py#L4267-L4269` [C5]。
- **轮转公式与推导核对**：`force_eplb.py#L24-L144` 实现取模轮转、整除校验、预建与缓存键 [C3]；由此推得单表连续布局下各卡最多差 1、跨 rank 偏移可累积成 `[4, 4, 4, 0]` 偏差以及覆盖 `log2phy` 后不适配静态/冗余摆放 [D]；压测吞吐与真实热点负载不可混用为工程推断 [I]。
- **待核**：本工作区无 NPU 实机环境，尚无标准 MoE 部署下开启 `enable_force_eplb` 的端到端耗时与 MC2 吞吐实测对照。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_force_eplb` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文与四版本演进对照。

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
| 标识 | `additional_config["enable_force_eplb"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:580` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.enable_force_eplb and self.eplb_config.dynamic_eplb and (vc.model_config is not None) and vc.model_config.is_moe:
    raise ValueError('enable_force_eplb cannot be mixed with dynamic_eplb.')
````
