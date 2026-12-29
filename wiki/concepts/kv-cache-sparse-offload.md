---
id: kv-cache-sparse-offload
title: Sparse KV offload：历史放主机，每步只搬这次要读的几行
type: feature
legacyAnchors:
  放到-glm-双机硬件这一关就过不去: 哪些解码节点能启用稀疏卸载
  硬件角色与混合布局门槛四项代码检查与假设热缓冲推算: 哪些解码节点能启用稀疏卸载
  常见误解: 哪些解码节点能启用稀疏卸载
  生产边界与防坑速查表: 哪些解码节点能启用稀疏卸载
  部署约束与排错核对: 哪些解码节点能启用稀疏卸载
summary: >-
  把稀疏注意力的完整主 KV 历史常驻宿主机 DRAM，设备 HBM 只保留全量索引缓存（indexer cache）和一小块定额热缓冲；每步选出 top-k 位置后仅把热缓冲缺失行搬回设备。在 Atlas A3 解码节点上，能装下多少历史取决于设备、主机和工作负载三项上限。
aliases:
  - Sparse KV Offload
  - 稀疏 KV 卸载
  - sparse_kv_offload
  - HiSparse
  - HiSparseConnector
  - SFA
  - LIM
  - resident buffer
  - 热缓冲
  - index_topk
  - topk_buffer_size
  - dram_size_per_dp_GB
  - 三路木桶预算
chapters:
  - '11'
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/layerwise_and_sparse_kv_cache_offloading.md#L1-L178'
  - 'vllm-ascend@4fdaeb39:docs/source/developer_guide/Design_Documents/layerwise_and_sparse_kv_cache_offloading.md#L42-L320'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1865-L1950'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_kv_offload.py#L70-L127'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_kv_offload.py#L681-L976'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L115-L350'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L2173-L2187'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/sfa_pd_rd2h/connector.py#L48-L95'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/request_identity.py#L3-L59'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/copy_sfa_topk_slots.py#L15-L20'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_kv_offload.py#L1522-L1555'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L943-L960'
  - 'vllm@62d4bc3c:vllm/config/attention.py#L175-L181'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L1805-L2142'
  - 'vllm@62d4bc3c:vllm/config/kv_transfer.py#L16-L47'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/hisparse/connector.py#L3-L20'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/__init__.py#L81-L84'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L852-L856'
  - 'vllm-ascend@4fdaeb39:docs/source/developer_guide/Design_Documents/disaggregated_prefill.md#L193-L207'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_sfa/connector.py#L26-L40'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: sparse-attention
    kind: builds-on
    note: 先看懂每个查询怎样挑出这一步要读的位置
  - to: kv-cache
    kind: builds-on
    note: 分清哪几类状态要保留，才知道搬走的是哪一份
  - to: pd-disaggregation
    kind: builds-on
    note: 它只能开在 PD 分离的 D 端，先看两端怎样交接历史
  - to: device-memory
    kind: builds-on
    note: 稀疏 KV 卸载的容量规划与搬运代价建立在主机内存、设备内存独立核算以及 H2D 传输的基础上；卸载将主 KV 放到主机，并未消除容量约束或恢复传输成本
  - to: kv-cache-cpu-offload
    kind: alternative-to
    note: 同样用主机内存，但那边是多存一份副本、按段取回；稀疏卸载把完整主历史挪到主机、设备只留 indexer 与热槽
  - to: kv-cache-layerwise-offload
    kind: alternative-to
    note: 逐层卸载在 Prefill 侧按整层流水搬运并与计算重叠；稀疏卸载在 Decode 侧把主历史常驻主机、每步仅搬回热缓冲缺失行，两者常在 P/D 两侧配合
  - to: recompute-cpu-offload
    kind: conflicts-with
    note: 稀疏卸载的启动配置显式禁止 Sparse KV offload 与 PreemptOffloadConnector 同开（经 MultiConnector 组合同样拦截）
contradicts: []
updated: '2026-12-28'
origin: gap
rawSources:
  - >-
    raw/sha256-2156c1d8806c7256e4e9cad16b37de3e441fbfb730e387519f6da3ec001a4bd7.md
  - >-
    raw/sha256-251a0f96459cdfefbae7a7039b8d662f8f3e6447070384f2bc3d8360984c7d09.md
  - >-
    raw/sha256-c8ab167c9edc3abbeacc66f4b9dfd5d9146b44ef43da29d04ef3befb85487376.md
---

## 历史全放在主机内存里，每一步只搬回这次要用的几行？

[KV cache](kv-cache.md) 保存每一层已处理位置的历史状态；在 [Sparse Attention（稀疏注意力）](sparse-attention.md) 中，每个查询先通过轻量打分模块 **indexer**（索引器，给全部历史打分）挑出得分最高的少量位置（如 `index_topk = 2,048`），主注意力只在这些挑中位置上做打分与加权汇合——没挑中的位置本步不读，但下一步还要参与挑选，所以全量历史必须保留。针对主注意力历史「存得多、每步读得少」的特征，Sparse KV offload（稀疏 KV 卸载）干脆把主注意力的完整历史全部挪到宿主机内存（DRAM），设备显存（HBM）里只保留全量索引缓存（indexer cache，每步要扫全部历史打分，搬出去等于没省）和一小块定额热缓冲（resident buffer）；每一步挑出要读的 `top-k` 位置后，只把热缓冲里缺失的那几行从主机搬回设备：

```wiki-diagram
file: kv-cache-sparse-offload
```

图中全量历史有 `8` 个位置、热缓冲有 `4` 个槽。本步选中位置 `2, 5, 6`：`2` 和 `6` 上一步搬过仍在热槽里直接命中，`5` 缺失，于是只从主机搬回 `5` 这一行，顶掉本步未选中且最久未用的槽（位置 `0`）。位置 `0` 的完整数据仍在主机池里，后续被选中时随时可再搬回。

## 为什么不整层搬回来：Decode 一步算得太少

Prefill（预填充）一次处理成百上千 token，单层计算时间长，有机会用[逐层卸载](kv-cache-layerwise-offload.md)让整层搬运藏在计算后面；而 Decode（解码）每步每请求只推进 `1` 个新 token（投机解码也仅验证少量草稿），整层搬运根本遮不住。因此稀疏卸载按 **[PD 分离](pd-disaggregation.md)** 架构分工：**常见搭配是 P 端做逐层卸载，D 端做稀疏按行卸载**（且管理器仅放行 **Atlas A3** 硬件，像 `Qwen3-8B` / `Qwen3-30B-A3B` 这类无 `index_topk` 的稠密 GQA 模型会在启动第一关直接报错）。

它之所以能省显存又控住带宽，靠两道过滤：**① 稀疏索引器只挑少量 `top-k` 位置；② 相邻两步挑中的位置常高度重合，热缓冲留住热行免重复搬运。** 代价有四项：

- **缺失行搬运挡在关键路径上。** 必须先查表并把缺失行 H2D（主机到设备）搬进热槽，本层主注意力才能开算。
- **命中率由模型和输入决定。** 相邻步重合度高则搬得极少，重合度低则退化为接近全搬 `top-k` 行。
- **主机内存须预先锁页开满。** 宿主机 DRAM 池按三路木桶上限预分配并做锁页注册。
- **热缓冲占定额显存。** 按「单步最大查询行数 × 每行热槽数」固定占用显存，与上下文长度无关。

对比站内三种利用主机内存的卸载路线，最关键的区别在于**主机放的是「备份」还是「主本」**：

| 对比维度 | Sparse KV offload（本页） | [KV cache CPU offload](kv-cache-cpu-offload.md) | [抢占 CPU 卸载](recompute-cpu-offload.md) |
| --- | --- | --- | --- |
| 主机存什么 | 稀疏层主注意力的**完整主历史** | 可复用前缀段的**冷副本** | 被抢占请求的**临时保存记录** |
| 设备留什么 | 全量 indexer cache + 定额热缓冲（不再开完整主 KV 池） | 完整显存块池照常运行 | 显存块池照常运行（让出块前等存完） |
| 搬运粒度 | 行级（单位置、单层） | 前缀段（chunk） | 整条被抢占请求的有效块 |
| 何时搬回 | 每一步 Decode，仅搬热缓冲缺失行 | 请求入场或重排命中主机前缀时 | 被抢占请求重新排入且保存就绪后 |

## 一步里搬几行：命中、缺失、换出（示意数）

先用直觉小算例走通热槽逻辑（设全量历史 `8` 个位置、每行 `1 KiB`、给本查询分配 `4` 个热槽；上步结束后热槽装着 `0, 2, 4, 6`，最久未用序为 `0, 4, 2, 6`；本步选中 `2, 5, 6`）：

1. **查表**：`2`、`6` 命中直接用；`5` 缺失，记为需搬 `1` 行。
2. **挑槽**：在未被本步选中的 `0`、`4` 里按 **LRU（最近最少使用）** 淘汰 `0`，把位置 `5` 填进第 `1` 个槽（下述槽号为 1 起始教学编号，对应 NPU 算子 0 起始槽索引 `[1, 0, 3]`）。
3. **搬运与换号**：从主机只搬 `5` 这 `1` 行进第 `1` 槽；将本步清单 `[2, 5, 6]` 重映射为热槽号 `[2, 1, 4]` 交给主注意力算子读取，未选中的 `4` 留在最旧端，新搬入的 `5` 与随后命中的 `2, 6` 依次刷至最新端，LRU 队列更新为 `4, 5, 2, 6`。

$$B_{\text{H2D}} = N_{\text{miss}} \times B_{\text{row}} = 1 \times 1\text{ KiB} = 1\text{ KiB}$$

| 方案对比（示意：每行 `1 KiB`，本步选中 `3` 行） | 搬回行数与算式 | 本步 H2D 历史行载荷 |
| --- | --- | --- |
| 不卸载（全量历史常驻显存） | $0 \times 1\text{ KiB}$ | **0 KiB**（显存须常驻全部 `8` 行） |
| 卸载但无热缓冲（每步搬全部选中行） | $3 \times 1\text{ KiB}$ | **3 KiB** |
| 卸载 + 热缓冲（仅搬缺失行） | $1 \times 1\text{ KiB}$ | **1 KiB** |

注意两点底线：**① 热槽数必须不少于单次选中的 `top-k` 位置数**（否则本步选中行装不下），常规路径同时要求热槽数能被逻辑块长整除；**② 默认走融合 LIM（Lightning Indexer Manager，热槽管理）+ Copy-SFA（融合缺失行拷贝的稀疏融合注意力）路径**（`use_fused_copy_sfa = enabled and not use_fused_overlap`），当 `topk_buffer_size = -1`（默认）时自动解析为 `(1 + 投机草稿数) × 2,048`（要求 `256` 对齐且 `<= 32,512`），并由运行时自动追加 `COPY_SFA_TAIL_BLOCKS = 2` 个尾块，无需手工加进配置值。

## 一步 Decode 的顺序：写新行、选、查表、搬、换号、算

```wiki-diagram
file: kv-cache-sparse-offload-step
```

执行路径上有四处工程细节容易被忽略：

- **新算出的 K/V 直接复制到主机池。** 新位置先落进临时设备张量，再直接拷贝进宿主机 DRAM 池，不会先在设备端建完整分页主池再往外搬[^keep-device-kv]。
- **热槽由谁管理？** 默认由 NPU 上的 `npu_fused_lightning_indexer_manage` 选槽，再由 `npu_fused_scatter_copy_sparse_flash_attention` 补搬并计算。打开 `use_fused_overlap` 后，CPU 工作区负责 LRU 规划，设备调用 `npu_fused_sparse_attention_overlap`。两条路径都要防止把已撤销的[投机草稿](speculative-decoding.md)当成有效历史。
- **如何识别跨步请求？** MRV2 给每次请求分配独立编号，主模型与草稿模型共享它。某一步没排到这个请求，编号仍然有效。只有移除请求状态才解除绑定，这样复用请求名时就不会误读上一条请求的热槽。
- **同 DP 组内 TP 各卡共用主机池且有组内同步。** [DP（数据并行）](data-parallel.md) 组内由 rank 0 负责把新行写进本 DP 组共享的主机 DRAM 池，同组其余 [TP（张量并行）](tensor-parallel.md) 卡每层搬回前先同步确认 rank 0 写完，再各自拉取自己缺失的行。

[^keep-device-kv]: 仅当开启内部调试开关 `keep_device_kv_cache = true` 时，运行时才会额外保留一份完整的设备端主 KV 分页池用于对照核验；正常生产部署必须保持关闭，否则无法省下主 KV 显存。

## 设备上还剩什么

把主注意力历史搬进主机后，NPU 显存上仍留着三类定额或随长度增长的张量：

| 留在设备显存上的对象 | 为什么不能搬去主机 | 显存占用口径 |
| --- | --- | --- |
| **全量 indexer cache** | 每步必须扫全部历史打分，才能选出本步 `top-k` 位置；搬去主机等于白卸载 | 随上下文长度线性增长，每张卡各持一份（可启用 `indexer_kv_dtype=int8`，不支持 `fp8`） |
| **每层热缓冲（`k` / `v` 或潜向量 + RoPE 段）** | 主注意力算子直接从热缓冲读取命中行与补搬行 | **默认融合 Copy-SFA（双缓冲池）**：$2(S+2)\bigl[2048(1+K)+2b\bigr] d \times 2\text{ B}$；**重叠路径**：$Q \times 2048(1+K) d \times 2\text{ B}$（单步最大查询行数 × 每行热槽数 × 单槽字节） |
| **槽表、缺失清单与拷贝工作区** | 每层记录各热槽映射与搬运地址表 | 随并发与层数线性增加，体量较小 |

用一组典型稀疏 MLA 静态配置代入核对（设 `S = 16` 并发、无投机 `K = 0`、块长 `b = 128`、单槽维 `d = 512 + 64 = 576`、BF16 `2 B`）：默认融合 Copy-SFA 路径会按 `2 * copy_sfa_pool_capacity` 分配双份热缓冲（每份含 `S + 2 = 18` 行，每行 `2048 + 2 × 128 = 2,304` 槽），单层热缓冲为

$$M_{\text{hot, Copy-SFA}} = 2 \times (16 + 2) \times (2048 + 2 \times 128) \times (512 + 64) \times 2\text{ B} = 95{,}551{,}488\text{ B} = 91.125\text{ MiB/层}$$

开启 `use_fused_overlap` 后，若单步预算充足，查询行数 $Q = 16$。只有默认 Copy-SFA 追加两个尾块，重叠路径每行仍是 2,048 槽。单层热缓冲为 $16 \times 2048 \times 576 \times 2\text{ B} = 36\text{ MiB}$。这两笔数只计热槽，规划 HBM 时还要给索引缓存和工作区留空间。

另外注意两点：**① 重叠路径的查询行数 $Q$不是并发请求数**，而是 $\min(\text{单步 token 预算},\; \text{最大并发} \times \text{每请求每步验证 token 数})$（开启投机解码时须乘验证数）；**② 主机池按 DP rank 核算、同 DP 组内 TP 各卡共享**，例如单机 D 端 `DP2 × TP8` 配 `dram_size_per_dp_GB = 128` 时主机预算合计 `256 GiB`（不再乘 `8`），但通信控制端口仍按 `DP × TP = 16` 个从 `kv_port` 起顺排占用。

## 池子能开多大：三条上限取最小

开启稀疏卸载后，最终可用块数由 `plan_sparse_kv_offload_memory` 同时核算三条「木桶上限」并取最小值，启动日志会明确打印 `limiting_factor` 指出谁是短板：

```wiki-diagram
file: kv-cache-sparse-offload-fig-a3-three-bucket
```

1. **设备上限（`npu`）**：可用 HBM ÷ 单块在设备侧的字节数（仅计 indexer 等设备常驻项，不含主 KV）。
2. **主机上限（`dram`）**：配给每个 DP rank 的主机内存（默认 `dram_size_per_dp_GB = 110` GiB），先扣除每主机层 `6 MiB`（`3 × 2 MiB` 地址对齐余量），再除以单块在主机侧的字节数。当主机上限小于设备上限时，日志会专门告警提示调大 `dram_size_per_dp_GB`。
3. **工作负载上限（`workload`）**：单条满长请求所需块数 × 最大并发 + `1` 个空块，避免无谓超额预分配。

由此可见，稀疏卸载并不是消灭容量限制，而是把瓶颈从昂贵的设备 HBM 转移到更充裕的宿主机 DRAM。

> **异构多组模型与 Atlas A2 对照**：双机 Atlas 800 A2 上的 `GLM-5.3-Flash` 会先后触及硬件（仅 A3）、角色（仅 D 端）、单缓存组与 `640` 块长整除四道代码门禁，其详细门禁漏斗与假设热缓冲（`3.75 GiB/卡`）推算已独立归档至 [GLM-5.3-Flash 分册五：本机分级卸载](glm-5-3-flash-pd-and-offload.md#本机分级卸载cpu-同步栅栏逐层节奏与稀疏卸载门槛)。

## P 算完的历史怎样送到 D 的主机池？

逐层部署可用 `SfaRemoteD2HConnector` 经 MemFabric 传输。Atlas A3 上还有一条拉取路径。两端直接配置 `MooncakeConnectorV2`，保持 `use_layerwise=false`，只在 D 开启 `sparse_kv_offload_config`，并设 `use_fused_overlap=false`。代理把同一份原始提示词发给两端，丢弃 P 采出的首个 token。

D 用一小块显存分批接收主 KV，再转存主机池。索引和热点、尾部 KV 直接读入显存。最后一批主机拷贝完成后，D 才能使用这段历史。

## HiSparse 也把历史放在主机，配置入口在哪里？

在 v0.34.0 的 MRV2 上，带 `index_topk` 的 DSA 模型还可选实验性的 HiSparse。用 `--attention-config '{"hisparse_config":{}}'` 指定注意力配置，并在 `--kv-transfer-config` 中选择 `HiSparseConnector`，把 `kv_connector_extra_config.host_pool_gib` 设为正数。只指定连接器时，vLLM 会补上默认注意力配置。只给注意力配置则缺少主机池，启动校验会报错。

昇腾复用上游调度器，由 `AscendHiSparseConnectorWorker` 执行搬运。HiSparse 要求保留完整输入所需容量，不支持 PP 或解码上下文并行大于 1。下面的 A3 部署表和 `--additional-config` 示例针对 `SparseKVOffloadConfig` 路径，不能直接套给 HiSparse。

## 哪些解码节点能启用稀疏卸载

| 检查项 | 稀疏卸载要求（`v0.34.0`） | 失败表现与处理 |
| --- | --- | --- |
| **硬件型号硬拦截（仅 Atlas A3）** | 启动配置直接拦 `950PR&950DT`（`is_950()` 抛 `ValueError`）；管理器初始化对非 Atlas A3（含 A2）抛 `RuntimeError` | 仅在 Atlas A3 节点部署；非 A3 设备不可强开 |
| **角色与拓扑红线（仅 PD 的 D 端）** | 必须配 `--kv-transfer-config` 且角色为 `kv_consumer`（D 端）；禁止 D 端 `CP > 1`（上下文并行）/ `PP > 1`（流水线并行）；联合部署须 `TP_P >= TP_D` 且整除 | 混部或 P 端开启触发 `AssertionError`；开 CP/PP 抛 `ValueError` |
| **禁止与 `PreemptOffloadConnector` 同开** | 启动校验显式检查是否包含 `PreemptOffloadConnector`（经 `MultiConnector` 组合同样拦截） | 直接抛 `ValueError`；抢占退路勿与稀疏卸载混配 |
| **主 KV 精度与单缓存组要求** | 主 KV 必须为 `BF16`（16 位脑浮点，不支持 `TQ4` 或 sparse SFA `C8`［8 位整数量化缓存］，但设备侧 LightningIndexer 可用 `int8`）；仅支持单缓存组与统一块长 | 多缓存组或主 KV 开 `C8` 分别抛 `ValueError` / `NotImplementedError` |
| **宿主机连续物理内存与锁页注册** | 主机池需按 `2 MiB` 地址对齐并经 MemFabric 锁页注册；`free -h` 空闲内存不能替代连续大页扫描 | 报 `Sparse KV offload offload.initialize failed.` 时先用 `mem_scan.py` 检查 `1 GiB`/`2 MiB` 连续页及[锁页三要素](host-memory-and-hugepages.md#mooncake--ascend-store-的锁页内存注册三要素) |
| **热槽上限与多服务端口冲突** | 默认 `topk_buffer_size = -1` 按 `(1 + 草稿数) × 2048` 计算，仅 Copy-SFA 另加 `2` 个尾块；D 侧另须从 `kv_port` 预留 `DP × TP` 个连续端口 | 勿手工多加尾块；同机多服务须错开每组的 `store_port_base + DP 序号`，调整 `store_port_base`（默认 `8500`）避端口撞车 |

## 对照源码

### 怎么开

需在 Atlas A3 的 D 节点准备 MemFabric Hybrid、驱动、Clang/OpenMP 及连续主机内存（P 节点搭配[逐层卸载](kv-cache-layerwise-offload.md)与 Memcache，网络预检见 [CANN 与 HCCL](cann-hccl.md#启动多机前先检查哪一层网络)）[S1]。D 端典型启动片段如下（融合重叠模式 `use_fused_overlap` 见[对应参数页](../params/use-fused-overlap-75a180fff6ab.md)）：

```bash
--additional-config '{
  "sparse_kv_offload_config": {
    "enabled": true,
    "topk_buffer_size": -1,
    "dram_size_per_dp_GB": 110
  }
}' \
--kv-transfer-config '{
  "kv_connector": "SfaRemoteD2HConnector",
  "kv_role": "kv_consumer",
  "kv_port": 20050
}'
```

### 源码位置

- **官方指南与设计文档**：部署依赖、已验证模型清单（GLM-5.1 / GLM-5.2 / DeepSeek-V3.2）与端到端架构见官方用户指南[S1]与设计文档[S2]。
- **启动与执行**。`SparseKVOffloadConfig` 校验模型、角色、并行度与互斥项[C3]。Copy-SFA 的尾块、融合算子和新行写入见[C4][C5]，请求编号与池容量见[C9][C10]。重叠算子与 CPU 规划工作区见[C11][C12]，块长校验见[C18]。
- **HiSparse**。配置推断、并行限制与必选连接器见[C13][C14]，主机预算见[C15]，昇腾工作端与注册见[C16][C17]。
- **热缓冲、三路木桶规划与 A3 拦截**：热缓冲尾块分配、共享端口、`plan_sparse_kv_offload_memory` 三项上限（扣 `6 MiB`/层对齐余量）与 `limiting_factor` 日志见 `sparse_kv_offload_manager.py`[C6]；管理器初始化仅放行 Atlas A3 的 `RuntimeError` 见同文件[C7]；两条传输路径与拉取限制见[S19][C20]。D 端 `SfaRemoteD2HConnector` 入口见 `sfa_pd_rd2h/connector.py`[C8]。
- **推导与待核边界**：`1 KiB/行` 下 `0 / 3 / 1 KiB` H2D 载荷对比与 `DP2 × TP8` 合计 `256 GiB` / `16` 控制端口为教学设定与公式推算[A][D]。待核：不同长上下文业务下热缓冲真实命中率、H2D 有效带宽及默认 Copy-SFA 与 `use_fused_overlap` 路径的端到端延迟对比需在 Atlas A3 实机压测[I]。
