---
id: use-fused-overlap-75a180fff6ab
title: use_fused_overlap
type: param
summary: >-
  Sparse KV Offload 的融合重叠 decode 开关，位于 additional_config.sparse_kv_offload_config，默认
  false；开启后把未命中 KV 的主机到设备搬运与 SFA 注意力计算放进同一流水线，并自动切离默认的 Copy-SFA 路径。
aliases:
  - use_fused_overlap
  - sparse_kv_offload_config.use_fused_overlap
  - 融合重叠 decode
  - npu_fused_sparse_attention_overlap
  - fused_overlap decode
legacyAnchors:
  一句话: 它控制哪条 decode 路径，和 Copy-SFA 是什么关系？
  为什么存在: 分段流水、TP 分工与对象常驻开销
  开了的代价: 报错陷阱、容量边界与版本演进
chapters:
  - '11'
origin: seed
verified: [releases/v0.34.0]
evidence: C
updated: '2026-12-29'
relations:
  - to: kv-cache-sparse-offload
    kind: builds-on
    note: 它选择卸载后端的融合 decode 路径；enabled 为真才选用该后端，配置解析仍先执行
  - to: ascend-config-system
    kind: builds-on
    note: 该开关嵌在 additional_config.sparse_kv_offload_config 下，误写顶层与嵌套拼错遵循 AscendConfig 校验规则
  - to: sparse-attention
    kind: builds-on
    note: 融合重叠路径面向稀疏注意力（SFA）的 TopK≤2048 token 级解码选择，与普通全注意力后端无关
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L1880'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1864-L1950'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_kv_offload.py#L510-L550'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_kv_offload.py#L1658-L1722'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L866-L950'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L709-L779'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L2173-L2187'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/layerwise_and_sparse_kv_cache_offloading.md#L162-L190'
  - 'vllm-ascend@4fdaeb39:csrc/attention/fused_scatter_copy_sparse_flash_attention/README.md#L29-L36'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L606-L613'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L816-L826'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L1214-L1242'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L1426-L1457'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_kv_offload.py#L1522-L1582'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_kv_offload.py#L1166-L1224'
  - 'vllm-ascend@4fdaeb39:csrc/attention/fused_sparse_attention_overlap/README.md#L184-L191'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2111-L2132'
rawSources:
  - >-
    raw/sha256-1a21571011dc2c27f03bfdbdc8f176aede00683bea89eba8fb984adc97bc1c50.md
  - >-
    raw/sha256-1aa8655fe7ae8108619083e6d270af174771aee2760cba56fafd6c548c5514f8.md
  - >-
    raw/sha256-1c59da4df8253b1864559c402edec81f81a87abece768a351f9febe5ec199eb7.md
  - >-
    raw/sha256-1fb4cbc8b649883d82379cdf2ec64a7e4ac0869acc0871371595b3bf1a7c8ce8.md
  - >-
    raw/sha256-233178675e07b68d1764045d4ad6269d760d2da052af9f453da011f3c89e19a6.md
  - >-
    raw/sha256-30bfc68d9d6c6cd14e897e08621272fd2703c84fe763ca84d30ff0df03a62926.md
  - >-
    raw/sha256-439f3d59c68ccbab5b7c12b7f491d8ac3c3e1a37dc972643dfd812e5f797f6a2.md
  - >-
    raw/sha256-487944627d866213f1a7080123d1b06364fdfd1236bf863485d634bc276f95bc.md
  - >-
    raw/sha256-79a5ae22b065a783af11ee034b70e8f7a2a05feeb4589e15b8dcd74952c8e662.md
  - >-
    raw/sha256-80f9325693f686699c926cb52fcbe2c1637294f0505b370c2046bc437e0a41ef.md
  - >-
    raw/sha256-921fbe7716cbd40fb8e821e8e7a64041b9406e2d298949703847854e5f605d34.md
  - >-
    raw/sha256-a1e07458f4f0725bc3e24a2c5bebdf8172180f4ba17cb41d513abef524ca22b8.md
  - >-
    raw/sha256-b0bf7c9b015725026d74fecb76f426e986e63df102a902ae4c3026d7e546bd7d.md
  - >-
    raw/sha256-b4c233521b02d2783805e7bb877b5cc54f0a1ce018f865c48fe3005500157cba.md
  - >-
    raw/sha256-b6dee85cabd61a407e769b3afe87cad9ebab694e8557acb71a692aba730e6c8a.md
  - >-
    raw/sha256-bb12681ba71dd7e1d6ac81a0dcc8f6eb79f44f0a62b8decbb7126f9e511359e3.md
  - >-
    raw/sha256-bbd4aafed4525034dfeffe1cc220567af4ff1a228edb1620d650c2bf595040b1.md
  - >-
    raw/sha256-bddcda0a13c3adcf3c60db59b54087b75b8e79a44f558dce1a8eef950c237ae8.md
  - >-
    raw/sha256-bfacc19702472408b9807eb9cbb7828d3e09d484fa40fe4128d3fa847cc446fa.md
  - >-
    raw/sha256-c464f43f6b53bd43e74846ad95a26448484a9ba179597922409ed7774ce99fff.md
  - >-
    raw/sha256-c72498576a170455c135d749651303ce5defbeb08b46a62e6c257bd2f15dcced.md
  - >-
    raw/sha256-c972368829e7e384b3c21d0815797ac0f5e2be6ddf069b67ecd9ccc8e557e677.md
  - >-
    raw/sha256-ca9a84111a41a3b9f040cdb3251cd2b13e2c00cf22725addb31dac226c9bc3b0.md
  - >-
    raw/sha256-d52e6721dafc61ddfe3628246bcae3cda0e6200d1a0263ff862b9e4889c9a67d.md
  - >-
    raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
  - >-
    raw/sha256-ebc514e0f60b58ff8115eb677ddc78fa222976b6c86c214942a1d9f8502a3fe7.md
  - >-
    raw/sha256-f0620a0aa51e253e6317b8c200fef748f9a19d4f602343246dd853e3c06121e5.md
  - >-
    raw/sha256-fe2af26a94621251f96093e5a90716b5df4e857765b404015df03057b65063a0.md
---
## 它控制哪条 decode 路径，和 Copy-SFA 是什么关系？

[稀疏 KV 卸载（Sparse KV Offload）](../concepts/kv-cache-sparse-offload.md) 把完整历史 KV 留在主机内存（DRAM），Decode（逐词生成阶段）每步只取稀疏索引器选中的少数历史行。先拿三行选择作概念示意：假设本步选中位置 `4, 8, 9`，设备显存侧的选择热缓存（Selection KV Cache）里已有 `4, 8` 可直接复用，缺失的位置 `9` 则需要从主机内存拷入（H2D，Host-to-Device）并写进选择热缓存供本步和后续步骤命中（实际按模型 TopK 选行上限与缓存容量运行）。`use_fused_overlap`（`bool`，默认 `false`）的作用，就是**在从主机搬运这些缺页行的同时，让下一段[稀疏快速注意力（SFA）](../concepts/sparse-attention.md)计算和选择热缓存更新在同一条流水线里交错推进**。

它与默认路径 **Copy-SFA** 通过只读派生属性二选一切换：
- **`use_fused_overlap: false`（默认 Copy-SFA）**：首次填充在同一算子内先拷齐请求级未命中清单再做注意力；稳态路径在算子内融合读取源索引 `topk_src_ids`、分段搬运每路查询的未命中 KV 并完成注意力计算。
- **`use_fused_overlap: true`（arch22 融合重叠）**：切入 `arch22`（昇腾 910B / Atlas A2 与 A3 的 CANN 自定义算子架构代号）多流与双缓冲融合重叠算子，把 H2D 缺页搬运、两阶段矩阵乘与选择热缓存更新交错排布。

**配置位置与 Atlas A3 / PD 分离 Decode 侧前提**：
- **默认要求 PD 分离 Decode 消费者与 Atlas A3**：`keep_device_kv_cache` 默认为 `false`，解析期因此强制要求 `--kv-transfer-config` 配置为 KV consumer（Prefill/Decode 分离部署中的 Decode 节点）。同时管理器初始化仅放行 **Atlas A3**（SFA 稀疏模型、BF16 主 KV、无流水线并行 PP 与上下文并行 CP）。切换两条 Decode 路径对比时延时，须带上 Decode 侧 consumer 配置（以下展示配置形式，本工作区无 NPU 实机执行验证）：

```bash
# Atlas A3、PD 分离 Decode 侧标准形式
vllm serve /models/DeepSeek-V3.2 \
  --tensor-parallel-size 8 \
  --kv-transfer-config '{"kv_connector":"SfaRemoteD2HConnector","kv_role":"kv_consumer","kv_port":20050}' \
  --additional-config '{"sparse_kv_offload_config":{"enabled":true,"dram_size_per_dp_GB":110,"use_fused_overlap":true}}'
```

  若仅在单实例混部环境做排障验证，必须显式加上 `"keep_device_kv_cache": true`。此时系统会打印告警并**照常分配完整设备主 KV 缓存**，不会带来序列长度或并发批量扩容收益。
- **必须写在嵌套块内，校验先于后端切换**：完整路径为 `additional_config["sparse_kv_offload_config"]["use_fused_overlap"]`。误写顶层在普通环境中会被 [AscendConfig](../concepts/ascend-config-system.md) 拒收，仅装有 `vllm_omni` 时告警过滤。工厂总是先校验嵌套块内字段，拼错子键名直接报错；`AscendSFABackend` 则只在 `enabled: true` 时才把元数据构造器与实现类换成卸载版本。

## 事实表

启用或排障 `use_fused_overlap` 前，先核对以下路径切换、常驻开销与报错文案陷阱：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["sparse_kv_offload_config"]["use_fused_overlap"]`（`bool = False`） | 须配合 `enabled: true` 才会替换注意力后端；嵌套内拼错键名直接报错 |
| 与 Copy-SFA 的关系 | 只读属性 `use_fused_copy_sfa = enabled and not use_fused_overlap` | 开启本开关会自动切离默认的 Copy-SFA 路径 |
| 角色与硬件限制 | 默认要求 PD 分离 Decode 侧（`is_kv_consumer`）；管理器仅放行 **Atlas A3** | 漏配 Decode 侧 consumer 且未开 `keep_device_kv_cache` 会触发启动断言；配置层先拒 950，管理器再限死 A3（窄于原生算子文档范围） |
| decode / prefill 分工 | 仅接管 decode（`_execute_fused_overlap_offload_decode`），prefill 交回父类 SFA | 混部排障开启 `keep_device_kv_cache: true` 时仍会分配设备主 KV，无法节省这部分显存 |
| 报错文案陷阱 | 内部两处报错仍写 `kv_offload_decode_config.use_fused_overlap=true` | 源码中并不存在 `kv_offload_decode_config`，排查该报错时实际应改 `sparse_kv_offload_config` |
| 算子与捕获门槛 | BF16 主 KV、单 TopK head、`TopK <= 2048`、选择状态须在图捕获前分配 | 图捕获期间触发选择状态重分配会直接报错 |

## 分段流水、TP 分工与对象常驻开销

```wiki-diagram
file: param-use-fused-overlap-pipeline
```

**重叠同时发生在算子内部与框架侧计划流**：
- **arch22 原生算子内部**：任务沿选出的 KV 维度分段推进——当前段合并 KV 并发出就绪信号，计算核等待就绪后执行第一次矩阵乘；前一段同步推进归一化与第二次矩阵乘，更早段处理输出，选择热缓存更新也嵌在流水中。它是按依赖交错的流水线而非整层搬完再整层算，但也并不消除所有等待。
- **Python 框架侧计划流**：图捕获条件下用辅助 NPU 流提交外部 LRU（最近最少使用淘汰）缓存计划并广播元数据；非捕获路径则在张量并行首卡 `tp_rank == 0` 同步准备计划，不能把两者都概括为全异步。

**配置被两处各自读取并带来常驻对象**。`AscendSFAKVOffloadImpl.__init__` 决定 Decode 是否进入 `_execute_fused_overlap_offload_decode`（源码中没有 `_forward_decode` 这个入口名）。`SparseKVOffloadManager.__init__` 与 `register_kv_caches` 则建立额外常驻资源与张量并行（TP）分工（主机大页与锁页内存注册要求见[主机内存与大页](../concepts/host-memory-and-hugepages.md)）：

| 维度 | 具体分配与职责 | 关键边界 |
| --- | --- | --- |
| 常驻 NPU stream 与计划张量 | `current_kv_save_stream`、`fused_plan_stream`，以及一块长度为 `1 + max_num_topk_rows` 的 int32 计划张量（再切出状态与槽位表） | 只要开启即常驻，无论实际前向是否走到融合分支 |
| 首次融合选择状态分配 | 块表、驻留状态、membership map（槽位归属映射表）与请求标识 | 不能把全部额外占用只算成那块 int32 计划张量；须在图捕获前按足够容量分配 |
| `tp_rank == 0` 职责 | 沿用主机 CPU 池分配（本就由 rank 0 分配、其余共享），并额外预热外部 LRU planner 的 OpenMP 线程池（判据 `if not (self.use_fused_overlap and self.tp_rank == 0): return 0`）；在「`tp_rank == 0` + 正在捕获 + 本步无 prefill」三条件齐备时用副流保存当前步 KV | 主机池共享并非本开关首次引入 |
| 其他 TP rank 职责 | 在初始化末尾按广播形状恢复共享 CPU 池的非拥有 GVA（全局虚拟地址）视图 | 供融合算子直接读取主机 KV（共享主机池视图依赖底层内存注册，见[主机内存与大页](../concepts/host-memory-and-hugepages.md)） |

## 报错陷阱、容量边界与版本演进

- **报错字符串指向不存在的配置块名**：membership map 分配与获取主机侧 CPU KV 输入两个专用入口都将 `use_fused_overlap` 作为硬前提（关闭即报错，不静默降级）。但两条报错原文至今仍写着：
  - `mapped membership allocation requires kv_offload_decode_config.use_fused_overlap=true`
  - `get_fused_overlap_cpu_kv_inputs requires kv_offload_decode_config.use_fused_overlap=true`
  除这两条字符串本身外，全仓并不存在 `kv_offload_decode_config` 配置块——真正该写的是 `sparse_kv_offload_config`。此外，membership map 行容量必须为正，零或负容量会被分配入口直接拒绝。
- **选择缓存容量、图捕获时机与产品范围区分**：Python 执行路径要求单个 TopK head，并检查所需块数不超过热缓存容量。原生算子 README 限定 token 级选择、TopK 最大 `2048`，并要求状态行与映射行按规定对齐。选择状态必须在图捕获前按足够容量分配，捕获期间触发重分配会直接报错。注意把**原生算子文档的产品/精度范围**与**服务侧门槛**分开核对：配置层先拒 `950PR&950DT`，随后管理器硬性要求 `AscendDeviceType.A3` 且主 KV 须为 BF16。同一主机上运行多个服务时，还需用同级的 [`store_port_base`](store-port-base-3f61bb2f7c15.md) 分配互不重叠的端口段，默认从 `8500` 起。
- **角色校验、混批回退与 `keep_device_kv_cache`**：默认 `keep_device_kv_cache=false` 仅允许在 PD 分离 Decode 侧（`is_kv_consumer`）启动，未配 consumer 会直接触发启动断言。混批（如混部排障下的 chunked prefill）时只有 Decode 走融合路径，Prefill 交回父类 `super()._execute_sparse_flash_attention_process` 并检查 `_check_device_kv_cache_exist()`。混部排障显式开启 `keep_device_kv_cache: true` 虽然能过校验，但仍会分配完整设备主 KV。
- **启用与对比顺序**：实际评估时，先通过 Atlas A3 硬件、稀疏模型与 PD 分离 Decode 侧角色校验，随后在相同命中率与批量负载下对照 Copy-SFA 与 `use_fused_overlap` 两条 Decode 路径（参考[官方指南](https://docs.vllm.ai/projects/ascend/en/latest/user_guide/feature_guide/layerwise_and_sparse_kv_cache_offloading.html)；本页无固定部署下的时延、搬运字节与显存峰值实测）。

## 对照源码

- `SparseKVOffloadConfig` 声明开关和 `use_fused_copy_sfa` 属性，检查模型与消费端角色 [C1][C2]。顶层未知键的处理见 [C17]。服务指南见 [S8]，Copy-SFA 的首次填充和稳态路径见 [S9]。
- `sfa_kv_offload.py` 读取配置 [C3]，按 Decode 与 Prefill 分派 [C4]。融合路径核对缓存容量 [C14]，捕获期间禁止重分配 [C15]，原生算子的 TopK 与对齐约束见 [S16]。
- `SparseKVOffloadManager` 检查 A3 和 BF16 [C7][C11]，分配双流与计划张量、预热首卡线程池 [C5][C10]。写回与计划流的条件见 [C12][C13]，两处报错里的 `kv_offload_decode_config` 见 [C6]。
- **待核**：缺固定部署下开启与关闭 `use_fused_overlap` 的 decode 时延、实际 H2D 搬运字节与显存峰值实机对照 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["sparse_kv_offload_config"]["use_fused_overlap"]` |
| 所属类 | `SparseKVOffloadConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:1880` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `SparseKVOffloadConfig.use_fused_overlap` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
