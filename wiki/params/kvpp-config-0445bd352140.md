---
id: kvpp-config-0445bd352140
title: kvpp_config
type: param
summary: >-
  AscendConfig 上的只读 KVPP 派生子配置，仅含 size 字段，由 enable_kvpp 与 TP×PCP 自动算出而非用户输入；直接写进 additional_config 会被静默剔除，v0.30.0 至 main 四版均支持。
aliases:
  - AscendConfig.kvpp_config
  - additional_config.kvpp_config
  - KVPP 配置对象
  - KVPPConfig.from_vllm_config
  - KVPP 派生子配置
legacyAnchors:
  一句话: 为什么它是派生对象而非用户输入键？
  为什么存在: 统一推导规则与 size > 1 触发的三条链路
  开了的代价: 误写静默过滤与校验条件演变
  误写静默过滤校验条件演变与-glm-双机分析: 误写静默过滤与校验条件演变
chapters:
  - '11'
origin: seed
verified:
  - releases/v0.30.0
evidence: C
updated: '2026-12-02'
relations:
  - to: kvpp
    kind: builds-on
    note: 该对象承载 KVPP 机制的派生读数，层划分、整层广播与收益限制全在那一页
  - to: ascend-config-system
    kind: builds-on
    note: 属于工厂注入字段而非用户输入，写入后被 _NON_USER_INPUT_KEYS 静默剔除
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L633'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L38-L38'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L64-L110'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1841-L1914'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/parallel_state.py#L108-L122'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/kv_cache_placement.py#L155-L190'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1133-L1160'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1659-L1662'
  - 'https://docs.vllm.ai/projects/ascend/en/latest/user_guide/feature_guide/kvpp.html'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 为什么它是派生对象而非用户输入键？

想开启按层分摊历史 KV Cache（键值缓存），应该在 `--additional-config` 中配置 **`"enable_kvpp": true`**，而不是手写 `kvpp_config`。多卡部署 **MLA（多头潜在注意力）** 模型时，同组每张卡原本都要保存一份**完全相同的全部层历史 KV**；[KVPP（KV Cache 流水线并行）](../concepts/kvpp.md#kvpp-是什么)把这些重复保存的层拆给组内各卡分别常驻，算到哪一层再通过广播临时发给同组其他卡。`kvpp_config` 就是 [AscendConfig](../concepts/ascend-config-system.md) 保存这份分工结果的内部只读对象（`frozen=True`），唯一字段是 `size: int = 1`（参与平分层级 KV 的卡数）。

配置工厂先调用 `KVPPConfig.from_vllm_config(vllm_config)` 读取 `additional_config["enable_kvpp"]`（默认 `False`），结合并行度算出 `size`，再作为关键字参数注入 `AscendConfig`。因为 `"kvpp_config"` 列在 `_NON_USER_INPUT_KEYS` 剥离名单里，用户硬写 `"kvpp_config": {"size": 4}` 会在 Pydantic 校验前被**静默剔除且无专门告警**——既不会覆盖派生结果，也不会像普通拼错键那样触发 `extra="forbid"` 报错。

拿一个简化数字看它怎么省显存（**示意**：60 层纯 MLA 模型、无 MTP，部署在 `TP = 8, PCP = 1`）：

- 不开 `enable_kvpp` 时，派生 `kvpp_config.size = 1`，8 张卡各自常驻全部 60 层历史 KV。
- 写 `"enable_kvpp": true` 后，工厂派生 $\text{size} = \text{TP} \times \text{PCP} = 8 \times 1 = 8$，按 `divmod(60, 8) = (7, 4)` 分给 8 张卡：前 4 张卡各常驻 8 层、后 4 张卡各常驻 7 层，每卡另留 2 层复用的暂存缓冲（scratch buffer）。单卡每块物理占用从 60 层降到最多 $8 + 2 = 10$ 层（放大比公式与天花板见 [`KVPPConfig.size`](size-40a1c2ca47b8.md)）。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 对象性质与真入口 | 内部冻结派生对象（唯一字段 `size: int = 1`）；用户入口为 `additional_config["enable_kvpp"]` | 不要手写 `kvpp_config`，它在 `_NON_USER_INPUT_KEYS` 中会被静默剔除且无告警 |
| `size` 推导公式 | `enable_kvpp` 为假时 `1`；为真时 `tensor_parallel_size × prefill_context_parallel_size` | `TP=1, PCP=1` 单卡即使写 `enable_kvpp: true`，`size` 仍为 `1`，不会触发 KVPP |
| 生效与校验阈值 | 建组、分层、换缓存分配路径与 `validate()` 均以 `size > 1` 为门槛 | `size == 1` 跳过 KVPP 专属报错，但布尔类型校验与服务其他检查照常执行 |
| 模型与图模式硬前提 | 非混合 MLA 模型、`DCP == 1`、`--enforce-eager` 或 `PIECEWISE` | 混入 KDA/GDN 的混合注意力模型或整图模式（`FULL_DECODE_ONLY`）在 `size > 1` 时启动即报错 |
| 支持的 KV 连接器 | `v0.30.0` / `v0.32.0rc`：`MooncakeConnectorV2`、`AscendStoreConnector`、`MultiConnector`；`v0.34.0+` 新增 `MooncakePushConnector` | Mooncake 连接器在 `kv_role == "kv_consumer"`（纯 Decode 节点）下必须关闭 KVPP |

## 统一推导规则与 size > 1 触发的三条链路

```wiki-diagram
file: param-kvpp-config
```

`KVPPConfig.from_vllm_config(vllm_config)` 只依赖 `vllm_config` 本身，因此配置工厂、平台校验、Worker 显存预算、层归属规划与缓存分配等多处入口都能复用同一纯推导公式，而不必先拿到 `AscendConfig` 单例。

因为 `size` 固定等于 `TP × PCP`（张量并行度 × 预填充上下文并行度），KVPP 的划分域天然局限于单个 DP 副本与单个 PP 阶段内部：在关闭 DCP（解码上下文并行，`DCP == 1`）时，MLA 缓存在 PCP 收集 KV 之后于 `TP × PCP` 域内各卡一致，层归属正好在这个复制域内分摊。

一旦 `size > 1`，框架同时打开三条链路（实现细节见 [KVPP 概念页](../concepts/kvpp.md)）：

- **建通信组**：创建 `kvpp` 通信组，并断言 `kvpp_size == global_pcp_size * global_tp_size`。
- **按层划分归属**：将目标层按 `size` 连续切分给组内各卡，除不尽时前几张卡各多持一层。
- **切换缓存分配与元数据发布**：Model Runner 改走 `allocate_kvpp_cache`；若挂接 Mooncake 等 KV 传输连接器，Worker 按层归属过滤对外发布的缓存元数据，只暴露本卡常驻层与未参与分层的 MTP 缓存，不发布复用暂存缓冲地址。

## 误写静默过滤与校验条件演变

**正确开启方式**：在 `--additional-config` 中传 `"enable_kvpp": true`，并配合 `--enforce-eager` 或 `PIECEWISE` 图模式（线上参考见 [KVPP 官方文档](https://docs.vllm.ai/projects/ascend/en/latest/user_guide/feature_guide/kvpp.html)）。把 `kvpp_config` 直接写进 JSON 不会报错，而是被静默忽略，极其隐蔽：

```bash
# 满足启动前提时，KVPP 仍按 TP×PCP=8 派生 size=8；手写的 size=4 被静默忽略
vllm serve /models/DeepSeek-V3 --tensor-parallel-size 8 --enforce-eager \
    --additional-config '{"enable_kvpp": true, "kvpp_config": {"size": 4}}'
```

- **`size == 1` 跳过专属检查**：单卡（`TP = 1, PCP = 1`）传 `"enable_kvpp": true` 时 `size` 仍为 `1`，不会调用 `validate()`、不会建组，也不会切缓存分配路径；确认是否生效须看日志中的 `kvpp` 组大小。
- **混合注意力模型边界**：KVPP 按层拆分的是随序列长度增长的 MLA 逐 token 历史缓存；混入 KDA / GDN 等定长递推状态层的混合模型在 `size > 1` 时会被「仅支持非混合 MLA」校验直接拒绝（详见 [KVPP 混合注意力边界](../concepts/kvpp.md#混合注意力边界kda-与稀疏-mla-共池为何无法套用-kvpp整层广播有多大)）。

## 对照源码

- **类定义、连接器白名单与工厂剥离**：`c09d3e20:ascend_config.py#L38, #L64-L110, #L633, #L1841-L1914` [C1][C2][C3][C4]。
- **建组、分层、缓存分配与平台校验**：`c09d3e20:distributed/parallel_state.py#L108-L122` [C5]、`core/kv_cache_placement.py#L155-L190` [C6]、`worker/worker.py#L1133-L1160` [C7] 与 `platform.py#L1659-L1662` [C8]；官方文档见 [S9]。
- **待核**：本工作区无 NPU 实机，尚缺开启 KVPP 前后的整层广播耗时、端到端时延与显存实测对比 [D][!]。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.kvpp_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有（内部派生对象） | `c09d3e20` |
| releases/v0.32.0rc | 有（内部派生对象） | `8b228fa5` |
| releases/v0.34.0 | 有（内部派生对象） | `7f89bbb5` |
| main | 有（内部派生对象） | `9228f19e` |

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 字段身份（不代表用户输入入口） | `AscendConfig.kvpp_config` |
| 类型 | `KVPPConfig` |
| 默认表达式 | `dataclasses.field(default_factory=KVPPConfig, kw_only=True)` |
| 定义 | `vllm_ascend/ascend_config.py:633` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：
