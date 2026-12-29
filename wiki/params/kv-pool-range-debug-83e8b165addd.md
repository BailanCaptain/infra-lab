---
id: kv-pool-range-debug-83e8b165addd
title: kv_pool_range_debug
type: param
origin: seed
evidence: C
summary: >-
  KV Pool 审计日志开关（默认 false）：设为
  true 后对 Mooncake 后端整键读写及分层 KV 传输的逐层区间与提交动作输出 [KVPOOL_RANGE_DEBUG] JSON 日志。
aliases:
  - additional_config.kv_pool_range_debug
  - VLLM_ASCEND_KVPOOL_RANGE_DEBUG
  - KVPOOL_RANGE_DEBUG
  - KV Pool 区间调试日志
relations:
  - to: mooncake-connector
    kind: builds-on
    note: 整键读写事件埋在 Mooncake 后端，分层区间与提交事件埋在 Layerwise KV 传输层
  - to: pd-disaggregation
    kind: builds-on
    note: 用于联调跨实例 KV 池读写偏移、长度与提交时序，正常线上流量应保持关闭
  - to: ascend-config-system
    kind: builds-on
    note: 从 additional_config 顶层读取开关，三处日志共用同一配置
verified: [releases/v0.34.0]
updated: '2026-12-29'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 三类审计日志事件与版本迁移
  开了的代价: 代价与互斥边界
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L682'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L52-L66'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/kv_transfer.py#L34-L86'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L773-L781'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L828-L836'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L61'
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

在联调基于外部缓存池 Ascend Store / [Mooncake](../concepts/mooncake-connector.md) 的 KV Pool（尤其是逐层异步传输 Layerwise 模式）时，最难排查的是「某几层的字节区间偏移算错了」或「数据发完但对端没收到提交标记」。`kv_pool_range_debug` 是在 `--additional-config` 顶层提供的结构化 JSON 审计日志开关（默认 `false`）：

```bash
vllm serve /models/Qwen3-30B-A3B \
  --tensor-parallel-size 4 --enable-expert-parallel \
  --kv-transfer-config '{"kv_connector":"AscendStoreConnector","kv_role":"kv_both","kv_connector_extra_config":{"lookup_rpc_port":"1","backend":"mooncake"}}' \
  --additional-config '{"kv_pool_range_debug": true}'
```

开启后，Ascend Store（KV Pool）传输链路会在 `INFO` 日志里打印带固定前缀 `[KVPOOL_RANGE_DEBUG]` 的单行紧凑 JSON，方便测试脚本直接按行过滤并核对整键操作、逐层地址区间和完成提交记录。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"kv_pool_range_debug": true}'` | 类型 `bool`，默认 `false`；仅在集成联调时临时打开 |
| 日志前缀与级别 | `logger.info("[KVPOOL_RANGE_DEBUG] {...}")` | 单行无空格紧凑 JSON，可直接用 `grep '\[KVPOOL_RANGE_DEBUG\]'` 提取校验 |
| 覆盖连接器范围 | `AscendStoreConnector` / `MooncakeConnectorStoreV1`（`ascend_store` 路径） | 走点对点直连 `kv_p2p` 的连接器（如 `MooncakeLayerwiseConnector`）不经过 `ascend_store`，不会触发这三处埋点 |
| 异常容错保护 | 日志序列化与输出外层包裹异常吞没保护 | 调试日志本身遇到非预期字段类型时绝不中断实际 KV 传输 |

## 三类审计日志事件与版本迁移

开启开关后，Ascend Store 的后端与分层传输路径按实际触发的传输事件输出三类 JSON 载荷：
1. **Mooncake 后端整键操作**（`mooncake_backend.py`）：批量写入或读取时，`whole_key` 记录方向 `put` / `get` 和当批键数，不含返回码；
2. **Layerwise 逐层区间传输**（`layerwise/kv_transfer.py`）：某次请求批次（`req_meta`）实际发生逐层切片收发时，每层汇总当批活跃键输出一条 `"event":"range"`，包含层号、各键的起始偏移与分段长度、请求字节数与返回码，用于核对 Prefill 与 Decode 两端切片几何是否一致；
3. **Layerwise 提交确认**：分层传输收尾提交时输出 `"event":"commit"` 及键数量与结果码，用于排查悬挂未提交的接收等待。若区间或提交日志中的 `results` 出现负值报错，可顺着键大小与地址区间继续核查宿主机锁页缓冲和内存注册状态（见[主机内存与大页](../concepts/host-memory-and-hugepages.md)）。

从旧启动脚本迁移时，把环境变量 `VLLM_ASCEND_KVPOOL_RANGE_DEBUG` 换成 `--additional-config` 中的布尔键。触发一次实际传输后，用 `grep '\[KVPOOL_RANGE_DEBUG\]'` 过滤 INFO 日志，按 `event` 区分整键、区间和提交。

## 代价与互斥边界

- **传输线程上的 JSON 序列化与日志 handler 开销**：埋点仅在实际走入 Ascend Store 整键读写或 Layerwise 逐层收发/提交时触发，未发生池传输的请求步不会打点。一旦进入 Layerwise 传输，每层完成当批拷贝后都会在传输线程内构造嵌套列表、调用 `json.dumps` 并交给 `logger.info`；真实 I/O 阻塞程度取决于活跃传输批次频次、模型层数以及当前 Python 日志 handler（如标准输出管道缓冲或同步写盘配置）。高并发压测与线上服务应保持默认的关闭状态，避免日志格式化与 handler 锁拖慢传输线程。

## 对照源码

- `kv_pool_range_debug` 默认关闭 [C1]。Mooncake 的 `put` 和 `get` 调用整键日志函数 [C4][C5]，`whole_key` 只报告方向与键数 [C2]。
- 逐层传输的 `range` 与 `commit` 载荷、日志级别和异常处理见 [C3]。官方配置表说明环境变量替换方式，并建议常规服务关闭逐层日志 [S6]。
- **待核**：尚无实机测量 Layerwise 高并发传输下打开本开关对 P99 首字时延（TTFT）的具体退化幅度 [!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["kv_pool_range_debug"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:682` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.kv_pool_range_debug` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
