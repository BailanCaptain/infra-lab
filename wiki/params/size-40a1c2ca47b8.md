---
id: size-40a1c2ca47b8
legacyAnchors:
  一句话: size 是什么，由谁算出、为什么不能手写？
  为什么存在: 建组、分层归属和显存放大上限怎么算？
  开了的代价: 调 TP/PCP 时的通信、余数代价与架构边界
  调-tppcp-时的通信与余数代价以及-glm-双机边界: 调 TP/PCP 时的通信、余数代价与架构边界
title: size
type: param
summary: >-
  KVPPConfig 唯一字段：KVPP 将单个 PP stage 上的层缓存划分给多少张卡（int，默认 1 表示关闭）；开启 enable_kvpp 后按 TP × PCP 自动派生且对象只读冻结，用户不能直接手写，层归属按 pcp_rank × TP + tp_rank 切分。
aliases:
  - KVPPConfig.size
  - kvpp_config.size
  - additional_config.kvpp_config.size
  - KVPP 组大小
  - kvpp_size
chapters:
  - '11'
origin: seed
verified:
  - releases/v0.30.0
evidence: C
updated: '2026-12-27'
relations:
  - to: kvpp-config-0445bd352140
    kind: builds-on
    note: size 是 kvpp_config 唯一的字段，推导链与静默剔除机制在那一页
  - to: kvpp
    kind: builds-on
    note: 它是 KVPP 分层广播的除数，广播时机与收益限制在那一页
  - to: tensor-parallel
    kind: builds-on
    note: 开启 enable_kvpp 后 size = TP × PCP，调整 TP 直接改变每卡常驻层数与容量上限
  - to: context-parallel
    kind: builds-on
    note: PCP > 1 时 size = TP × PCP，按 pcp_rank × TP + tp_rank 划分各卡层归属
  - to: kv-cache-spec
    kind: builds-on
    note: 各卡按常驻层加 2 层暂存缓冲核算每块物理字节与逻辑块上限
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L68'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L64-L109'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/kv_cache_placement.py#L19-L46'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/kv_cache_placement.py#L155-L190'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/parallel_state.py#L108-L122'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1133-L1160'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/kvpp_cache.py#L30-L55'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1659-L1662'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## size 是什么，由谁算出、为什么不能手写？

**`KVPPConfig.size`** 是 `ascend_config.py` 中 `KVPPConfig` 类的唯一字段，表示单个流水线并行阶段（PP stage）内参与平分层级历史 KV Cache 的卡数。多卡部署 MLA（多头潜在注意力）模型时，同组卡默认各存一份相同的历史 KV；开启 [KVPP](../concepts/kvpp.md) 后，各层历史 KV 会拆给组内多张卡分别常驻，用到哪层再广播。

它是整数类型、默认 `1`（表示每卡存全层、KVPP 关闭）。只有 `size > 1` 时才进入建组、专属校验与分层缓存分配路径；`KVPPConfig` 声明为 `frozen=True`，构造完成后运行时不可修改。

用户**不能也不需要手写 `size`**：

- 启动时只需在 `--additional-config` 中设置布尔开关 `"enable_kvpp": true`。工厂方法 `KVPPConfig.from_vllm_config()` 会自动按 `tensor_parallel_size × prefill_context_parallel_size`（即 [TP](../concepts/tensor-parallel.md) × [PCP](../concepts/context-parallel.md)）算出 `size`。
- 直接写 `{"kvpp_config": {"size": 4}}` 会在配置构造前被工厂静默剔除，无法覆盖真实并行拓扑（详见 [`AscendConfig.kvpp_config`](kvpp-config-0445bd352140.md)）。它只切分单个 DP 副本、单个 PP 阶段内的 `TP × PCP` 复制域，不跨 DP 也不跨 PP。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 字段身份与默认 | `KVPPConfig.size`（只读 `int = 1`）；用户入口为 `additional_config["enable_kvpp"]` | 不能手写 `kvpp_config.size`，外层 `kvpp_config` 会被工厂静默剔除 |
| 派生计算公式 | `enable_kvpp` 为假时 `1`；为真时 `TP × PCP` | 单卡 `TP=1, PCP=1` 即使开启 `enable_kvpp`，派生 `size` 仍为 `1` |
| 层归属规则 | `divmod(非 MTP 层索引数, size)` 连续切段；`owner = pcp_rank × TP + tp_rank` | 余数层分给前 `remainder` 张卡，全组可用块数受拿层最多的卡限制；MTP 层每卡各留一份 |
| 容量放大天花板 | 每卡固定另留 `2` 层暂存缓冲，理想放大比 $\dfrac{L}{\lceil L / \text{size} \rceil + 2} \le \dfrac{L}{3}$ | `size` 是除数而非显存放大倍数；60 层模型卡数再多放大比也跨不过 `20×` |
| 模型与运行前提 | `size > 1` 时要求非混合 MLA、`DCP = 1`、`--enforce-eager` 或 `PIECEWISE` | 四版本窗口（`v0.30.0` 至 `main`）均保持同一派生与分层规则 |

## 建组、分层归属和显存放大上限怎么算？

`size` 的核心作用是一句分层除法。`map_kvpp_layers_to_owners()` 先把本 PP stage 参与切分的层按层索引排序并排除 MTP 草拟层（同一层索引下的多个缓存名归同一个 owner），再用 `base, remainder = divmod(len(layer_indices), kvpp_size)` 将层索引连续切成 `size` 段：前 `remainder` 个 rank 各拿 `base + 1` 层，其余 rank 各拿 `base` 层；MTP 缓存不参与切分，每卡各留一份。

```wiki-diagram
file: param-kvpp-size
```

围绕这句分层除法，三处运行时逻辑同步读取 `size > 1`：

| 检查位置 | `size > 1` 时的行为 | 关键边界 |
| --- | --- | --- |
| `parallel_state.py` 建通信组 | 创建名为 `kvpp` 的通信组 | 断言 `kvpp_size == global_pcp_size * global_tp_size`，防止绕过工厂篡改 |
| `platform.py` 专属校验 | 调用 `kvpp_config.validate(vllm_config)` | `TP = 1, PCP = 1` 时 `size == 1`，跳过专属校验与建组 |
| `worker.py` + `allocate_kvpp_cache()` | 构建 `KVPPPhysicalCachePlan` 并分配常驻层与暂存缓冲 | 规划期按 `kvpp_rank = pcp_rank × TP + tp_rank` 定位归属，分配期取 `get_kvpp_group().rank_in_group` |

以 **10 层非混合 MLA 模型、无 MTP、`TP = 2, PCP = 2`** 为例核对分层除法与 `owner_rank`（**示意**）：派生 $\text{size} = 2 \times 2 = 4$，`divmod(10, 4) = (2, 2)`，前 2 个 rank 各拿 3 层，后 2 个 rank 各拿 2 层：

| `(pcp_rank, tp_rank)` | `kvpp_rank = pcp × 2 + tp` | 本卡常驻层索引 | 常驻层数 | 含 2 层 scratch 的物理层数 |
| --- | --- | --- | --- | --- |
| `(0, 0)` | `0` | `L0, L1, L2` | `3` | `5` |
| `(0, 1)` | `1` | `L3, L4, L5` | `3` | `5` |
| `(1, 0)` | `2` | `L6, L7` | `2` | `4` |
| `(1, 1)` | `3` | `L8, L9` | `2` | `4` |

全组可分配的逻辑块数由最重卡（`rank 0` 与 `rank 1`，各占 5 层）决定，因此该例块数容量放大比为 $10 / (3 + 2) = 2\times$，而非卡数 `4×`。

**一般规律下，`size` 是除法的分母，不等于显存容量放大倍数。** 每卡每个物理块的字节数为「本卡常驻层字节 + `KVPP_SCRATCH_BUFFER_COUNT × 最大单层字节`」，其中暂存缓冲数固定为 `2`（一层计算、一层预取）。在各层每块均占 $b$ 字节、无 MTP、可用显存相同且忽略向下取整的简化假设下，设总层数为 $L$，拿层最多的卡持有 $\lceil L / \text{size} \rceil$ 层：

| 模式 | 每卡每块物理字节（简化算例） | 相对不开 KVPP 的块数容量比 |
| --- | --- | --- |
| 不开 KVPP（`size = 1`） | $L \cdot b$ | $1\times$ |
| 开启 KVPP（`size > 1`） | $(\lceil L / \text{size} \rceil + 2) \cdot b$ | $\dfrac{L}{\lceil L / \text{size} \rceil + 2}$ |

当 $\text{size} \ge L$ 时放大倍数封顶在 $L / 3$（例如 60 层模型卡数再多也跨不过 `20×`），这道天花板正来自写死的 2 块暂存缓冲；若开启 MTP 或层规格不等大，实际放大比还会更低。

## 调 TP/PCP 时的通信、余数代价与架构边界

- **调大或调小 TP 联动常驻层数与整层广播载荷**：在 `PCP = 1`、层数可整除且各层等大的例子里，从 TP8 降到 TP4 会让每卡常驻层数翻倍，但因每卡固定保留 2 层暂存缓冲，块数预算按 $(L/8 + 2) / (L/4 + 2)$ 缩减而非严格减半（例如 64 层模型每卡物理层数从 `10` 层增至 `18` 层，预算约为原来的 `55.6%`）；反过来增大 TP 腾出显存扩充 `num_blocks` 后，整层广播发送的是按已分配 `num_blocks` 构造的缓冲，单次广播字节也会随之增大。
- **层数除不尽时的余数木桶效应**：`divmod` 让前 `remainder` 个 rank 多拿一层，最终全局可用块数取各卡 `get_num_blocks` 的最小值，多拿一层的卡会拉低全组容量（缓存页换算见 [KV Cache 规格](../concepts/kv-cache-spec.md#一层要存的状态怎样变成缓存池里的一页)）。
- **纯 MLA 架构门槛**：`KVPPConfig.validate()` 拒绝非 MLA 或混合注意力模型（含 KDA / GDN 定长递推状态层，见[线性注意力](../concepts/linear-attention.md)），因为定长状态与逐 token 增长的注意力 KV 无法共用同一套按层平分与整层广播协议。

## 对照源码

- **字段声明与派生规则**：`c09d3e20:ascend_config.py#L64-L109` [C1][C2]。
- **每块物理字节与分层归属**：`c09d3e20:core/kv_cache_placement.py#L19-L46, #L155-L190` [C3][C4]（`KVPP_SCRATCH_BUFFER_COUNT = 2`，等大层简化放大比 $L / (\lceil L / \text{size} \rceil + 2)$ 与上限 $L / 3$ 为静态推导 [D]）。
- **建组、分配与平台校验**：`c09d3e20:distributed/parallel_state.py#L108-L122` [C5]、`worker/worker.py#L1133-L1160` [C6]、`worker/kvpp_cache.py#L30-L55` [C7] 与 `platform.py#L1659-L1662` [C8]；全局块数由最小卡容量决定为结合 `get_num_blocks` 语义推断 [I]。
- **待核**：本工作区无 NPU 实机，尚缺具体模型开启 KVPP 后的每卡容量与端到端时延实测对照 [!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 字段身份（不代表用户输入入口） | `KVPPConfig.size` |
| 类型 | `int` |
| 默认表达式 | `1` |
| 定义 | `vllm_ascend/ascend_config.py:68` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `KVPPConfig.size` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有（内部派生字段） | `c09d3e20` |
| releases/v0.32.0rc | 有（内部派生字段） | `8b228fa5` |
| releases/v0.34.0 | 有（内部派生字段） | `4fdaeb39` |
| main | 有（内部派生字段） | `d9945916` |
