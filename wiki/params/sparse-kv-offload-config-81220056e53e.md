---
id: sparse-kv-offload-config-81220056e53e
title: sparse_kv_offload_config
type: param
origin: direct
evidence: C
summary: >-
  sparse_kv_offload_config 让 A3 解码端把稀疏注意力的主 KV 放在主机内存里，设备保留索引和选中行的缓冲区，不能与 HiSparse 同开。
aliases:
  - additional_config.sparse_kv_offload_config
  - SparseKVOffloadConfig
  - 稀疏 KV 卸载配置
relations:
  - to: kv-cache-sparse-offload
    kind: builds-on
    note: 主机缓存与设备热点行的读写分工
  - to: pd-disaggregation
    kind: builds-on
    note: 预填充与解码两端承担不同的传输角色
  - to: use-fused-overlap-75a180fff6ab
    kind: builds-on
    note: 两条解码路径使用不同的搬运算子
  - to: store-port-base-3f61bb2f7c15
    kind: builds-on
    note: 多实例需要分配互不重叠的本机端口段
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L747'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1864-L1950'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2043-L2133'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1146-L1151'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1373-L1378'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_kv_offload.py#L1-L19'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L2173-L2187'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L817-L856'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L334-L349'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L572-L589'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/sfa_pd_rd2h/connector.py#L79-L90'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_sfa/config.py#L19-L45'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ucm_connector/connector.py#L37-L48'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L99-L110'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/config_utils.py#L38-L50'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/mooncake_sfa_v2.md#L115-L124'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/mooncake_sfa_v2.md#L14-L25'
---
## 只读少量历史词元，为什么还要在卡上存整段历史？

稀疏注意力（SFA）先用索引挑出这一步要读的历史位置。若索引仍在卡上，就可以把完整的键和值（KV）放进主机内存，只为选中的行预留设备空间。省下的显存要用主机内存和额外的搬运时间来换。

下面演示 A3 上[预填充与解码分离](../concepts/pd-disaggregation.md)时的解码端配置格式，未在 NPU 上运行。使用 `SfaRemoteD2HConnector` 时，提供 KV 的预填充端须关闭卸载，接收 KV 的解码端须开启。

```bash
vllm serve /models/DeepSeek-V3.2 --tensor-parallel-size 8 \
  --kv-transfer-config '{"kv_connector":"SfaRemoteD2HConnector","kv_role":"kv_consumer","kv_port":20050}' \
  --additional-config '{"sparse_kv_offload_config":{"enabled":true,"topk_buffer_size":4096,"store_port_base":8600}}'
```

## 事实表

| `SparseKVOffloadConfig` 可写子键 | 默认值 | 配置含义 |
| --- | --- | --- |
| `enabled` | `false` | 开启[主机卸载](../concepts/kv-cache-sparse-offload.md)及专用 SFA 执行路径 |
| `topk_buffer_size` | `-1` | 自动推导或填写正整数，单位是词元行数 |
| `dram_size_per_dp_GB` | `110` | 每个数据并行组的主机内存预算，正整数，代码按 GiB 换算 |
| `keep_device_kv_cache` | `false` | 混部调试可设为真，仍分配设备主缓存，无法借此增加并发或序列长度 |
| [store_port_base](store-port-base-3f61bb2f7c15.md) | `8500` | 本机 MemFabric 存储起始端口，基值及加上数据并行组编号后的端口都须在 1 至 65535 之间 |
| [use_fused_overlap](use-fused-overlap-75a180fff6ab.md) | `false` | 默认由融合索引管理和 Copy-SFA 维护热点行，开启后由重叠算子从共享主机池读取 |

## 为什么静态表写着 Any，传入数字却报错？

启动工厂先取出子字典，省略时用空字典。`from_additional_config` 拒绝非字典，构造并校验对象后，工厂剔除原始键，再把实例传给 `AscendConfig`。即使关闭卸载也会检查数字范围。`topk` 是内部字段，初始为 0，启用后从模型的 `index_topk` 读取。`use_fused_copy_sfa` 是计算属性，仅在开启卸载且关闭重叠算子时为真。两者都不能写进 JSON。

`topk_buffer_size=-1` 时按 `(1 + 投机词元数) × 2048` 推导。没有投机词元时得到 2048，有两个时得到 6144。启用后容量须至少覆盖模型的 `index_topk`，运行时还要能被块大小整除。例如每块 128 行、模型选 2048 行时，填 2049 能过下限检查，却会在块对齐检查失败。

## 配置通过后还要检查什么？

| 检查位置 | 会阻止启动或限制使用的条件 |
| --- | --- |
| 模型与拓扑 | 必须有 `index_topk` 且不能有 `compress_ratios` 属性。流水线并行度及预填充、解码上下文并行度都应为 1。默认要求 KV 消费端，拒绝 `PreemptOffloadConnector` |
| 硬件与缓存 | 配置先拒绝 950 系列，管理器只接受 A3，还需要配套自定义算子。单 KV 头的主缓存须用 BF16，拒绝主缓存 C8、TQ4、HIF8 量化。设备常驻的稀疏索引缓存可用 C8 |
| 其他缓存方案 | 配置了 `attention_config.hisparse_config` 就不能同时开启卸载。UCM 由独立的 `UCMConnector` 接入，不能作为本对象的子键，也不能据此推断两者可以组合 |
| Mooncake 传输 | 要求直连 `MooncakeConnectorV2`，使用拉取模式并保持 `use_layerwise=false`。不支持 `MooncakePullConnector`、分层传输、嵌套在 MultiConnector 内、重叠算子或 DSpark，消费端失败策略须为 `fail` |

估算内存时应按数据并行组分别留预算。若同机两个组从 8600 起绑定，实际使用 8600 和 8601。示例中的 20050 属于传输连接器，改它解决不了共享存储端口冲突。

## 对照源码

- 类型、取值校验和启用条件见 [C2][C15]，工厂预解析、剔除原键与注入见 [C3]。
- 主缓存量化与 HiSparse 互斥见 [C4][C5]。两条计算路径见 [C6]，管理器设备、缓存、端口和内存检查见 [C7][C8][C9][C10]，扩展算子检查见 [C14]。
- 直传角色见 [C11]，Mooncake 约束与传输模式见 [C12][S17]，UCM 独立接入见 [C13]。
- Mooncake 的六项参数及默认值见 [S16]。6144 行的自动容量和 2049 行的对齐反例由参数规则推得 [D]。端口 8600 与 8601 只属于示例中的两个组 [A]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["sparse_kv_offload_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `Any` |
| 默认表达式 | `dataclasses.field(kw_only=True)` |
| 定义 | `vllm_ascend/ascend_config.py:747` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

Still factory-injected: construction depends on vllm_config.

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.sparse_kv_offload_config.enabled and (self.uses_packed_sfa_main_cache or is_hif8_c8_kv_quant):
    raise NotImplementedError('Sparse KV offload does not support SFA main-cache quantization (C8, TQ4 or HIF8). Sparse LI C8 is supported because the indexer cache remains device-resident.')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.sparse_kv_offload_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
