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
verified:
  - releases/v0.30.0
evidence: C
updated: '2026-12-02'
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
    note: Mooncake 逐层数据面采用 block_key 协议合并同块各层存储，且仅支持纯 TP 拓扑
contradicts: []
sources:
  - >-
    vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/yuanrong_backend.py#L20
  - >-
    vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/ascend_store_connector.py#L100-L155
  - >-
    vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/__init__.py#L52-L73
  - >-
    vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/pool_scheduler.py#L69-L135
  - >-
    vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/pool_scheduler.py#L315-L330
  - >-
    vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/sfa_pd_rd2h/connector.py#L70-L80
  - 'vllm@ced6857a:vllm/config/vllm.py#L1760-L1785'
  - >-
    vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/kv_cache_pool_ascend_store.md#L1400-L1425
  - >-
    vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/context_parallel.md#L113-L118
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
| Yuanrong 同名同步要求 | `YR_CONFIG_PATH` JSON 内的 `YuanrongConfig.use_layerwise`（文末自动生成区钉点） | 使用 Yuanrong 后端时须与 `kv_connector_extra_config` 中的值保持一致，代码不会自动互检 |
| 图模式强制改写 | 开启后将含整图的 `cudagraph_mode`（如 `FULL_DECODE_ONLY`）自动覆写为 `PIECEWISE` | 逐层异步等待/存出无法录进整图；若同时传了 `--enforce-eager` 则最终落为 `NONE` |
| 并行拓扑与角色限制 | Mooncake `block_key` 仅支持纯张量并行（`PP/PCP/DCP > 1` 报错）；KV 池 + PCP 仅支持 `false` | `v0.34.0+` 另禁止与 HiSparse 同开，并移除旧键 `consumer_is_to_put`（改由 `save_decode_cache` 取代） |
| 后端数据面门槛 | `v0.30.0` 按协议注册表分流；`v0.34.0+` 拆出 `LayerwiseKVPoolScheduler` 强校验 `layerwise_data_plane in ("block_key", "gva")` | `v0.34.0+` 上未登记这两种逐层数据面的后端开启 `use_layerwise: true` 会直接抛 `ValueError` |

## 开启后牵动的三类分叉与后端协议

```wiki-diagram
file: param-use-layerwise
```

关闭 `use_layerwise` 时，连接器不在每层计算前后分别等待和提交单层 KV（后台仍按配置启用发送线程或可选异步接收线程，并非完全单线程串行）。开启后，调度与后端出现三类核心分叉：

1. **外部命中查询起点与强制加载**：非逐层模式从 `num_computed_tokens // block_size` 开始查外部命中，逐层模式直接从块 0 起步。且逐层模式下即使本轮无需新增块分配，只要存在外部池跳过加载计数（`store_skip_tokens > 0`），就仍须触发池数据加载。
2. **调度侧整批异步加载标志置为 `False`**：调度器对整批加载返回 `self.load_async and not self.use_layerwise`（`v0.34.0+` 拆出的 `LayerwiseKVPoolScheduler` 直接固定 `self.load_async = False`）。这只表示调度器不走整趟前向级的异步加载分支，既不修改配置里的 `load_async` 原值，也不代表底层后端停用后台传输线程。
3. **后端逐层协议与数据面分流**：传统按层键把层号写进键名；[Mooncake](../concepts/mooncake-connector.md) 的 `block_key` 数据面则将同一块内各层放在同一远端对象的不同字节区间内逐层写入，把远端对象数从 `块数 × 层数 × 存储 rank 数` 降到 `块数 × 存储 rank 数`（KV 总有效载荷不变；外部池宿主机锁页缓冲与内存注册要求见[主机内存与大页](../concepts/host-memory-and-hugepages.md)）。`v0.30.0` 通过协议注册表区分 Mooncake（`"block_key"`）与 Memcache（`"gva"`），Yuanrong 未登记两种协议时走通用按层 key 线程路径；`v0.34.0+` 则在独立逐层调度器中硬性要求 `layerwise_data_plane in ("block_key", "gva")`（详见文末四版本演进对照）。

## 图模式改写与拓扑约束

- **整图模式会被自动改写成 `PIECEWISE`**：`AscendStoreConnector.requires_piecewise_for_cudagraph` 直接返回 `use_layerwise`。vLLM 启动检测到连接器开启逐层存取且图模式（见 [ACL Graph](../concepts/acl-graph.md)）含整图时，会输出告警并将 `cudagraph_mode` 覆写为 `PIECEWISE`（分段图模式，把不能进图的通信/异步钩子留在图外）：
  > KV connector %s requires PIECEWISE CUDA graph mode due to layerwise async operations that cannot be captured in CUDA graphs. Overriding cudagraph_mode from %s to PIECEWISE.
  若同时传入了 `--enforce-eager`（禁用图捕获），后续配置收敛仍会把图模式最终置为 `NONE` 并将最大捕获宽度归零，排查时应核对最终生效值。
- **并行拓扑、CP、HiSparse 与角色限制**：
  - 连接器构造期调用 `validate_layerwise_topology` 校验后端协议。Mooncake `block_key` 路径因键名不含流水线并行（PP）或上下文并行（PCP/DCP）坐标，只要 `PP`、`PCP`、`DCP` 任一大于 `1` 就抛 `ValueError("Mooncake block-key layerwise currently supports TP-only topology; ...")`，同时拒绝 Prefill 与 Decode 两端 TP 大小不一致。
  - 官方[上下文并行（PCP）](../concepts/context-parallel.md)指南明确要求 KV 池化配合 PCP 时仅支持 `use_layerwise=false`。
  - `v0.32.0rc` 起禁止 `kv_consumer` 在仅存 decode 缓存且未开 `consumer_is_to_put` 时启用逐层模式；`v0.34.0+` 进一步废弃 `consumer_is_to_put`（传该键直接抛 `ValueError`，统一由 `save_decode_cache` 控制），并明确禁止 HiSparse 缓存布局开启 `use_layerwise=true`（要求整块传输与 `kv_role=kv_both`）。

## 混合注意力模型逐层搬运哪几类缓存

混合架构同时包含按位置增长的标准注意力 KV 历史与固定形状的线性递推状态（两类状态的组织差异见[线性注意力](../concepts/linear-attention.md)）。`AscendStoreConnector` 通过 `requires_mamba_state_copy_after_layer_load = self.use_layerwise` 在逐层加载完成后复制混合递推状态，确保每层前向开始前递推状态已就位。

不传 `--kv-transfer-config` 的单机常规部署与[历史 GLM 双机算例](../concepts/glm-5-3-flash-two-node.md#部署前提)均不构造该连接器，四处同名键都不会被读取（混合模型各层载荷与异构状态边界详见[逐层 KV 卸载页](../concepts/kv-cache-layerwise-offload.md)）。

## 对照源码

- **Yuanrong 静态定义与公共主入口**：`v0.30.0` 基线 `YuanrongConfig.use_layerwise` 见 `yuanrong_backend.py#L20` [C1]；公共主入口与 `requires_piecewise_for_cudagraph`、`requires_mamba_state_copy_after_layer_load` 见 `ascend_store_connector.py#L100-L155` [C2]；后端协议注册见 `backend/__init__.py#L52-L73` [C3]；独立 P2P 连接器默认 `true` 见 `sfa_pd_rd2h/connector.py#L70-L80` [C6]。
- **调度分叉与图模式覆写**：`pool_scheduler.py#L69-L135, #L315-L330` 实现块 0 查询起点、`validate_layerwise_topology` 与 `load_async` 分叉 [C4][C5]；vLLM 上游将整图覆写为 `PIECEWISE` 见 `vllm@ced6857a:vllm/config/vllm.py#L1760-L1785` [C7]；官方文档要求 Yuanrong 配置一致及 PCP 下禁用逐层见 `kv_cache_pool_ascend_store.md#L1400-L1425` 与 `context_parallel.md#L113-L118` [S8][S9]。
- **待核**：混合注意力模型接入 `AscendStoreConnector` 并开启 `use_layerwise` 被切为 `PIECEWISE` 时的端到端启动与 decode 时延开销，本仓库缺实机测试数据 [D][!]。

## 版本谱系

范围限定为 `vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/yuanrong_backend.py` 中的 `YuanrongConfig.use_layerwise` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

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
| 字段身份（不代表用户输入入口） | `YuanrongConfig.use_layerwise` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/yuanrong_backend.py:20` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：
