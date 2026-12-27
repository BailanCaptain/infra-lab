---
id: store-port-base-3f61bb2f7c15
title: store_port_base
type: param
origin: seed
evidence: C
summary: >-
  v0.34.0 起在 additional_config.sparse_kv_offload_config 下新增的 MemFabric 共享稀疏卸载存储基准 TCP 端口（int，默认 8500，范围 1–65535）；第 i 个数据并行组绑定 tcp://127.0.0.1:(store_port_base + i)，用于避免同主机网络命名空间下多实例端口争用。
aliases:
  - sparse_kv_offload_config.store_port_base
  - SparseKVOffloadConfig.store_port_base
  - additional_config.sparse_kv_offload_config.store_port_base
  - 稀疏卸载存储基准端口
relations:
  - to: kv-cache-sparse-offload
    kind: builds-on
    note: 稀疏注意力（SFA）主机卸载架构与 MemFabric 共享存储作用在那一页讲，本页聚焦多实例部署时的基准 TCP 端口分配
  - to: ascend-config-system
    kind: builds-on
    note: 对应 SparseKVOffloadConfig.store_port_base 字段，受 Pydantic 端口区间校验与运行时偏移上界双重保护
verified:
  - releases/v0.30.0
updated: '2026-12-27'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 端口偏移规则与多实例隔离
  开了的代价: 生产边界与防坑速查表
sources:
  - >-
    vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/ascend_config.py#L1904
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L1891-L1922'
  - 'vllm-ascend@d9945916:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L336-L353'
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/feature_guide/layerwise_and_sparse_kv_cache_offloading.md#L175-L190
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/feature_guide/mooncake_sfa_v2.md#L118-L126
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

`sparse_kv_offload_config.store_port_base` 用于配置[稀疏 KV Cache 主机卸载（Sparse KV Offload）](../concepts/kv-cache-sparse-offload.md)底层 MemFabric 共享存储监听的**起始 TCP 端口号（默认 `8500`）**。

在 `v0.30.0` 与 `v0.32.0rc` 中，稀疏卸载存储端点没有暴露可配端口基准，当同一台宿主机（或同一网络命名空间）并行拉起多个开启稀疏 KV 卸载的 `vllm serve` 实例（例如同机多卡拆成两个独立服务、或同机共置 P 与 D 实例）时，不同服务会争抢同一个默认本机端点导致启动冲突或串库。自 `v0.34.0` 起新增 `store_port_base` 后，只需给每个独立服务分配互不重叠的起始端口段即可彻底隔离：

```bash
# 同机第 2 个独立稀疏 KV 卸载服务（PD 解码节点，DP=4；第 1 个占 8500-8503，第 2 个改从 8600 起）
# 注：非 PD 解码节点做单机联调时，须在 sparse_kv_offload_config 中显式开启 "keep_device_kv_cache":true
vllm serve /models/DeepSeek-V4.1-Flash \
  --tensor-parallel-size 2 \
  --data-parallel-size 4 \
  --kv-transfer-config '{"kv_connector":"SfaRemoteD2HConnector","kv_role":"kv_consumer","kv_port":20050}' \
  --additional-config '{"sparse_kv_offload_config":{"enabled":true,"store_port_base":8600}}'
```

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"sparse_kv_offload_config":{"store_port_base": <int>}}'` | 整数，默认 `8500`；未开启 `enabled=true` 时虽会做范围校验，但不启动 MemFabric 存储 |
| 端口计算公式 | `store_port = store_port_base + data_parallel_index` | 绑定地址固定为本机回环 `tcp://127.0.0.1:<store_port>` |
| TP 与 DP 共享规则 | 同一个 DP 组内的全部 TP Rank 共用同一个端口；不同 DP 组按 `data_parallel_index` 递增各占一个端口 | 若单服务有 `DP` 个数据并行组，需预留连续 `DP` 个 TCP 端口：`[store_port_base, store_port_base + DP - 1]` |
| 双重范围校验 | 配置解析期要求 `1 <= store_port_base <= 65535`；运行期拼接后要求 `1 <= store_port_base + data_parallel_index <= 65535` | 任一检查不通过均直接抛 `ValueError` |
| 版本可用性 | `v0.34.0` 起引入（`main` 延续） | `v0.30.0` 与 `v0.32.0rc` 的 `SparseKVOffloadConfig` 尚无此键，传入会报未知字段错误 |

## 端口偏移规则与多实例隔离

`resolve_sparse_kv_offload_store_url` 按数据并行组索引拼接本机存储端点：

- 单个服务内，第 `i` 个数据并行组（`data_parallel_index = i`，从 `0` 开始）的所有张量并行（TP）Rank 共享同一个地址 `tcp://127.0.0.1:(store_port_base + i)`。
- 多个服务部署在同一宿主机网络命名空间（例如 `--network=host` 容器或多进程直接拉起）时，必须确保各服务的端口区间 `[store_port_base, store_port_base + DP - 1]` 彼此完全不相交，也不要与服务 API 端口、Mooncake / HCCL 端口重叠。

举个最小算例：若同机运行 2 个服务，每个服务均为 `TP=2, DP=4`（各占 4 个端口）：
- 服务 A 保持默认 `store_port_base=8500`，占用 `8500`、`8501`、`8502`、`8503`；
- 服务 B 设为 `store_port_base=8600`，占用 `8600`、`8601`、`8602`、`8603`，留出足够安全间隔。

## 生产边界与防坑速查表

| 危害等级 | 触发条件 | 实际后果 | 应对方式 |
| --- | --- | --- | --- |
| 运行期冲突（端口争用） | 同机共享网络命名空间的两个稀疏 KV 卸载服务都沿用默认 `8500`，或端口段间距小于第一个服务的 `DP` 数 | 两个服务争抢同一个本机 MemFabric TCP 端点，导致连接冲突或初始化异常 | 按 `服务 k 的 store_port_base >= 上一服务基准 + 上一服务 DP 数`（建议步长 100）分段规划 |
| 启动期硬拦截 | `store_port_base` 小于 `1` 或大于 `65535` | `SparseKVOffloadConfig._validate_values` 直接抛 `ValueError` | 选用 `1024–60000` 之间未占用的高位端口段 |
| 运行期硬拦截 | `store_port_base` 靠近 `65535`，叠加 `data_parallel_index` 后超过 `65535` | `resolve_sparse_kv_offload_store_url` 抛 `ValueError` | 确保 `store_port_base + max_dp_index <= 65535` |
| 历史版本不兼容 | 在 `v0.30.0` 或 `v0.32.0rc` 上使用本字段 | `SparseKVOffloadConfig` 开启严格键校验，启动期直接拒绝未知字段 | 升级到 `v0.34.0+`，或在旧版本中使用独立容器网络命名空间隔离默认端口 |

## 对照源码

- **字段定义与范围校验**：`SparseKVOffloadConfig.store_port_base: int = 8500` 与 `1 <= store_port_base <= 65535` 校验见 `ascend_config.py#L1891-L1922` [C1][C2]。
- **端点拼接与偏移上界校验**：`resolve_sparse_kv_offload_store_url` 按 `store_port_base + data_parallel_index` 构造 `tcp://127.0.0.1:{store_port}` 见 `sparse_kv_offload_manager.py#L336-L353` [C3]。
- **官方配置与专题指南**：`layerwise_and_sparse_kv_cache_offloading.md#L175-L190` [S4] 与 `mooncake_sfa_v2.md#L118-L126` [S5]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["sparse_kv_offload_config"]["store_port_base"]` |
| 所属类 | `SparseKVOffloadConfig` |
| 类型 | `int` |
| 默认表达式 | `8500` |
| 定义 | `vllm_ascend/ascend_config.py:1904` [C1] |
| 版本 | main · d99459164dddfb6115d7ec6b07fe476a77706a92 |

字段注释：

Base TCP port of the MemFabric shared offload store. The data parallel group ``i`` binds ``store_port_base + i``. Independent services that share a network namespace must use distinct bases.

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if not 1 <= self.store_port_base <= 65535:
    raise ValueError('sparse_kv_offload_config.store_port_base must be a valid TCP port')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `SparseKVOffloadConfig.store_port_base` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| main | 有 | `d9945916` |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 无 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
