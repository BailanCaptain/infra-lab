---
id: use-layerwise-b475778cd352
title: use_layerwise
type: param
summary: >-
  AscendStoreConnector 的逐层 KV 存取开关，位于 --kv-transfer-config 的
  kv_connector_extra_config，默认 false；开启后按层搬运 KV，并在含整图配置下改用 PIECEWISE。
origin: seed
aliases:
  - 逐层 KV 存取开关
  - kv_connector_extra_config.use_layerwise
  - layerwise 总开关
  - YuanrongConfig.use_layerwise
  - AscendStoreConnector use_layerwise
legacyAnchors:
  一句话: 它配在哪里，四处同名键怎么区分？
  为什么存在: 开启后牵动的三类分叉与后端协议
  开了的代价: 图模式改写与拓扑约束
  图模式改写拓扑与混合缓存约束及-glm-双机说明: 混合注意力模型逐层搬运哪几类缓存
chapters:
  - '11'
verified: [releases/v0.34.0]
evidence: C
updated: '2026-12-29'
relations:
  - to: kv-cache-layerwise-offload
    kind: builds-on
    note: 这个键就是那一页讲的「按层搬」的总开关，机制、收益和 buffer 复用在那一页，本页只讲键本身
  - to: kv-pool
    kind: builds-on
    note: >-
      它是 AscendStoreConnector 的 kv_connector_extra_config 里的一个键，连接器怎么挂上 vLLM KV
      Connector 接口在那一页
  - to: acl-graph
    kind: builds-on
    note: 开启逐层 KV 存取后，vLLM 启动校验会强制将含整图的 cudagraph_mode 改写为 PIECEWISE
  - to: mooncake-connector
    kind: builds-on
    note: Mooncake 逐层数据面采用 block_key 协议合并同块各层存储，可在满足拓扑约束时与 PCP 或 DCP 配合
contradicts: []
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/yuanrong_backend.py#L25'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/ascend_store_connector.py#L167-L245'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/pool_scheduler.py#L34-L74'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/pool_scheduler.py#L284-L337'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L321-L367'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/sfa_pd_rd2h/connector.py#L69-L77'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L1887-L1920'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/kv_cache_pool_ascend_store.md#L1450-L1458'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/context_parallel.md#L126-L129'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/memcache_backend.py#L232-L238'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/base.py#L73-L80'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/yuanrong_backend.py#L20-L60'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/kv_cache_pool_ascend_store.md#L26-L31'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/kvpp.md#L133-L145'
rawSources:
  - >-
    raw/sha256-23467f7f139db9a53e6ecbaf45be36cc9a098e0b3c74958d818cfcef293e03bb.md
  - >-
    raw/sha256-441664d27d5f3034774f1bb5c29ddb42b87c829349dc5e8c5ba85c6a74670d91.md
  - >-
    raw/sha256-49388e84579cdc8f10f93fd1d7974542a23ed9026c66310523568e431b6540ec.md
  - >-
    raw/sha256-669514da04972a318ae33b644177e18d6c100c687828799c60d6aaf0457cc877.md
  - >-
    raw/sha256-84a06911f48172d7de4f5cff23cad81af64f94ce321d0683ff92f4a67769b16b.md
  - >-
    raw/sha256-d3d9a827c7c10514c64a59996d439dd3073b7e210488d124f267f418725693c2.md
---
## 它配在哪里，四处同名键怎么区分？

`use_layerwise` 是[逐层 KV 卸载（Layerwise KV offload）](../concepts/kv-cache-layerwise-offload.md)的总开关：开启后，KV cache 在显存和外部存储之间由整趟前向存取降为**按层加载、等待与存出**。以提前预取一层示意：计算第 `L` 层时可以搬入第 `L+1` 层的历史并存出已完成层的缓存，具体能重叠多少取决于后端、预取距离与搬运速度（完整机制与收益见概念页，本页聚焦配置键本身）。

**它不在 `additional_config` 里**。全仓 `vllm_ascend/` 都不从 `additional_config` 读取该键；公共主入口位于 `--kv-transfer-config`（见 [KV Pool](../concepts/kv-pool.md)）内的 `kv_connector_extra_config`：

```bash
--kv-transfer-config '{"kv_connector":"AscendStoreConnector","kv_role":"kv_producer",
  "kv_connector_extra_config":{"backend":"memcache","use_layerwise":true}}'
```

仓内和外围生态共有**四处同名键**，归属与默认值各不相同，且没有自动校验去核对它们是否一致：

| 同名位置 | 归属与默认值 | 关键说明 |
| --- | --- | --- |
| `AscendStoreConnector` 的 `kv_connector_extra_config["use_layerwise"]` | 公共主入口，`bool = false`（`.get()` 取原值） | 无类型强转，JSON 写字符串 `"false"` 会按 Python 真值判断成开启 |
| P2P 连接器 `kv_p2p/sfa_pd_rd2h` 的 `kv_connector_extra_config["use_layerwise"]` | 独立点对点（P2P）连接器，默认 **`true`** | 与 `AscendStoreConnector` 的默认 `false` 相反 |
| Yuanrong JSON 配置文件（`YR_CONFIG_PATH`）中的 `YuanrongConfig.use_layerwise` | Yuanrong 后端自用配置，默认 `false` | **文末自动生成区钉的是这一处**；官方要求与第 1 处保持一致，错配会改变调度器客户端初始化（查 key 异常可记错并按未命中返回） |
| UCM YAML 配置文件（`UCM_CONFIG_FILE`）顶层 `use_layerwise` | 外部 `ucm` 包直接读取（不走 `kv_connector_extra_config`） | 部署示例里集中式配 `false`、P2P 与混部配 `true`，详见 [UCM](../concepts/ucm.md)；本仓包装层只转发不读取 |

连接器、SFA P2P 与 Yuanrong 这三处入口均不经 `AscendConfig` 的未知键校验，拼错键名会使该入口静默回落默认值（后续是否报错取决于执行路径）；UCM 配置文件由外部包解析，不能套用这里的结论。

## 事实表

启用 `AscendStoreConnector` 逐层 KV 传输前，先核对配置位置、字符串布尔陷阱、图模式覆写与并行拓扑限制：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 公共配置入口与默认 | `--kv-transfer-config` 内的 `kv_connector_extra_config["use_layerwise"]`（默认 `false`） | **不在 `additional_config` 里**；用 `.get()` 取原值无强转，JSON 写字符串 `"false"` 会被判为真 |
| Yuanrong 同名同步要求 | `YR_CONFIG_PATH` JSON 内的 `YuanrongConfig.use_layerwise`（文末自动生成区钉点） | 使用 Yuanrong 后端时须与 `kv_connector_extra_config` 中的值保持一致，但该后端未声明逐层数据面，连接器开启逐层模式会被调度器拒绝 |
| 图模式强制改写 | 开启后将含整图的 `cudagraph_mode`（如 `FULL_DECODE_ONLY`）自动覆写为 `PIECEWISE` | 逐层异步等待/存出无法录进整图；若同时传了 `--enforce-eager` 则最终落为 `NONE` |
| 并行拓扑与角色限制 | Mooncake `block_key` 允许 PCP 或 DCP 之一大于 1 | DCP 大于 1 时不能启用 KVPP。HiSparse 要求整块传输和 `kv_role="kv_both"` |
| 后端数据面门槛 | `LayerwiseKVPoolScheduler` 只接受 `block_key` 和 `gva` | 后端没有声明这两种协议之一时，开启逐层模式会抛 `ValueError` |

## 开启后牵动的三类分叉与后端协议

```wiki-diagram
file: param-use-layerwise
```

关闭 `use_layerwise` 时，连接器不在每层计算前后分别等待和提交单层 KV（后台仍按配置启用发送线程或可选异步接收线程，并非完全单线程串行）。开启后，调度与后端出现三类核心分叉：

1. **外部命中从哪一块查起**。连续查询时，Mooncake 的 `block_key` 从块 0 开始查。`gva` 通常跳过已在本地算完的前缀。启用逐层缓冲复用后，较早层的 KV 可能已被换出，`gva` 也要从头查。
2. **调度侧整批异步加载标志置为 `False`**：`LayerwiseKVPoolScheduler` 将 `self.load_async` 固定为 `False`。这只表示调度器不走整趟前向级的异步加载分支，既不修改配置里的 `load_async` 原值，也不代表底层后端停用后台传输线程。
3. **后端逐层协议与数据面分流**：传统按层键把层号写进键名；[Mooncake](../concepts/mooncake-connector.md) 的 `block_key` 数据面则将同一块内各层放在同一远端对象的不同字节区间内逐层写入，把远端对象数从 `块数 × 层数 × 存储 rank 数` 降到 `块数 × 存储 rank 数`（KV 总有效载荷不变；外部池宿主机锁页缓冲与内存注册要求见[主机内存与大页](../concepts/host-memory-and-hugepages.md)）。Memcache 声明 `gva`，按全局虚拟地址传输。Yuanrong 的 JSON 虽有同名字段，其后端继承的 `layerwise_data_plane` 为 `None`，无法通过逐层调度器的协议检查。

## 图模式改写与拓扑约束

- **整图模式会被自动改写成 `PIECEWISE`**：`AscendStoreConnector.requires_piecewise_for_cudagraph` 直接返回 `use_layerwise`。vLLM 启动检测到连接器开启逐层存取且图模式（见 [ACL Graph](../concepts/acl-graph.md)）含整图时，会输出告警并将 `cudagraph_mode` 覆写为 `PIECEWISE`（分段图模式，把不能进图的通信/异步钩子留在图外）：
  > KV connector %s requires PIECEWISE CUDA graph mode due to layerwise async operations that cannot be captured in CUDA graphs. Overriding cudagraph_mode from %s to PIECEWISE.
  若同时传入了 `--enforce-eager`（禁用图捕获），后续配置收敛仍会把图模式最终置为 `NONE` 并将最大捕获宽度归零，排查时应核对最终生效值。
- **并行拓扑、CP、HiSparse 与角色限制**：
  - Mooncake 的 `block_key` 拒绝 Prefill 与 Decode 两端 TP 大小不一致，也不允许 PCP 和 DCP 同时大于 1。启用 DCP 时还要求 `put_step >= DCP`，并禁用 KVPP。
  - [上下文并行](../concepts/context-parallel.md)配合 KVPP 时，Mooncake 逐层池化要求显式配置 `load_async=false`。
  - 按官方指南，Mooncake 和 Memcache 的 Decode 节点开启逐层存取还需设置 `save_decode_cache=true`。传入 `consumer_is_to_put` 会报错。HiSparse 布局则要求整块传输与 `kv_role="kv_both"`。

## 混合注意力模型逐层搬运哪几类缓存

混合架构同时包含按位置增长的标准注意力 KV 历史与固定形状的线性递推状态（两类状态的组织差异见[线性注意力](../concepts/linear-attention.md)）。`AscendStoreConnector` 通过 `requires_mamba_state_copy_after_layer_load = self.use_layerwise` 在逐层加载完成后复制混合递推状态，确保每层前向开始前递推状态已就位。

不传 `--kv-transfer-config` 的单机常规部署与[历史 GLM 双机算例](../concepts/glm-5-3-flash-two-node.md#部署前提)均不构造该连接器，四处同名键都不会被读取（混合模型各层载荷与异构状态边界详见[逐层 KV 卸载页](../concepts/kv-cache-layerwise-offload.md)）。

## 对照源码

- `YuanrongConfig.use_layerwise` 的字段与 JSON 解析见 [C1][C12]，同名键一致性要求见 [S8]。公共入口和独立 P2P 入口分别见 [C2][C6]。
- `LayerwiseKVPoolScheduler` 校验数据面并关闭整批异步加载 [C3]，两种连续查找的起点见 [C4]。基类默认无逐层协议 [C11]，Mooncake 与 Memcache 分别声明 `block_key` 和 `gva` [C5][C10]。
- vLLM 在连接器要求分段捕获时改写整图模式，随后再检查 eager [C7]。Decode 存储要求、PCP 与 KVPP 组合约束见 [S13][S9][S14]。
- **待核**：混合注意力模型接入 `AscendStoreConnector` 并开启 `use_layerwise` 被切为 `PIECEWISE` 时的端到端启动与 decode 时延开销，本仓库缺实机测试数据 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 字段身份（不代表用户输入入口） | `YuanrongConfig.use_layerwise` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/yuanrong_backend.py:25` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/yuanrong_backend.py` 中的 `YuanrongConfig.use_layerwise` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
