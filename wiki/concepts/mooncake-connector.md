---
id: mooncake-connector
title: Mooncake 连接器：先对好块号，再按层搬历史状态
type: feature
legacyAnchors:
  复杂异构实战对照glm-双机为何未启用与静态换算: 怎样排查跨实例交接失败
  放到-glm-双机这套部署没有开-mooncake-连接器: 怎样排查跨实例交接失败
  五组混合缓存的地址换算与-1p1d-搬运量推演: 怎样排查跨实例交接失败
  常见误解: 一次交接什么时候才算完成
  生产边界与防坑速查表: 怎样排查跨实例交接失败
  怎么开与核验要点: 开箱启动配方单机-1p1d-示例
summary: >-
  从 P/D 两套独立块池无法共享块号出发，讲清昇腾 Mooncake 连接器如何由调度侧管账押块、由 worker 侧按 base + block × stride 换算显存地址并驱动 TransferEngine 直传 KV 状态；对照 V1 整批拉、Layerwise 逐层推、V2 三线完成泳道、D2RH 两跳及 Ascend 910B3 真机实测边界。
aliases:
  - Mooncake 连接器
  - Mooncake Connector
  - KV Connector
  - KV 连接器
  - MooncakeConnector
  - MooncakeLayerwiseConnector
  - MooncakeHybridConnector
  - MooncakeConnectorV2
  - MooncakePullConnector
  - MooncakePushConnector
  - MooncakeD2RHConnectorV1
  - D2RH
  - HIXL KV 传输
  - KVConnectorBase_V1
  - KVConnectorRole
  - kv_transfer_config
  - kv_connector_extra_config
  - kv_port
  - Mooncake TransferEngine
  - 逐层推 KV
  - Dest buffer device_id
  - transfer_executor_base.cpp
chapters:
  - '18'
order: 20
sources:
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/disaggregated_prefill.md#L1-L60'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/features/pd_disaggregation_mooncake_single_node.md#L145-L392'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/mooncake_layerwise_adaptation_and_optimization.md#L1-L60'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/__init__.py#L21-L135'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L175-L245'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L789-L900'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L1875-L2055'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L2235-L2250'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L879-L899'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1020-L1044'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1410-L1436'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/connector.py#L235-L270'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/base_worker.py#L110-L122'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/pull_scheduler.py#L730-L750'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_layerwise_connector.py#L770-L875'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/utils/utils.py#L10-L110'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1079-L1390'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/pull_worker.py#L174-L207'
  - 'vllm-ascend@d9945916:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/pull_worker.py#L100-L102'
  - 'vllm-ascend@d9945916:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/pull_worker.py#L214-L304'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: pd-disaggregation
    kind: builds-on
    note: 先弄清 P、D 为什么要交接、交接停在提示词的哪个位置；本页只讲交接由谁、怎样搬
  - to: kv-cache
    kind: builds-on
    note: 搬的是各层留下的历史状态；标准单组 KV 与混合状态各自多大在那一页
  - to: block-table
    kind: builds-on
    note: 块号只在本实例块池内有效，需通过起始地址与块间距换算为远端与本地显存地址
  - to: cann-hccl
    kind: builds-on
    note: 跨实例传输依赖设备网络连通性及 ADXL / RDMA / HIXL 等底层传输底座
  - to: large-scale-ep
    kind: builds-on
    note: 多个 DP rank 共用一个握手端口基址时，每个 rank 的端口怎样排
  - to: kv-pool
    kind: alternative-to
    note: 同一个连接器插口，池按内容指纹存取、不和某个对端配对
contradicts: []
updated: '2026-12-07'
origin: gap
rawSources:
  - >-
    raw/sha256-59cd517fa0e9762eac01116769938c0da8cc0eb60e87fc7698f37102c916de46.md
  - >-
    raw/sha256-8ce4d437165176e09d85b4648b3d2c958a56064f74dc11da7304eeff8c0bcb48.md
---

## Mooncake 连接器是什么？

把一条请求的预填充（Prefill，简称 P）和解码（Decode，简称 D）拆进两套独立实例后（见 [PD 分离](pd-disaggregation.md)），P 显存里的「7 号块」和 D 显存里的「3 号块」分属两套独立的 [KV cache](kv-cache.md) 块池，逻辑编号和虚拟地址互不相通。

**Mooncake 连接器是 `vllm-ascend` 对接 vLLM 跨实例状态插口（`KVConnectorBase_V1`）的主力实现：调度侧负责配对块号、挂起等待请求并延迟归还源块（押块）；worker 侧把逻辑块号换算成已注册的设备显存区间，再驱动 Mooncake 传输引擎（`TransferEngine`）在 P 卡与 D 卡显存间批量直传。**

```wiki-diagram
file: mooncake-connector
```

图中 3 层模型、占 2 个块的请求串起固定三步：① **块号配对**（`P#7, 12 → D#3, 5`）；② **按层成批搬运**（把 1 个逻辑块在各层的显存片段分别对号搬运）；③ **完成通知与放行**（V1 拉取由 D 结束尝试后通知 P 放块并决定放行或报错；Layerwise 推送由 P 写完末层后回调唤醒 D）。

生态中三个高频缩写分属连接器层与底层传输库，切勿混为一谈：

- **Mooncake TransferEngine（昇腾 PD 主力传输引擎）**：承载本页连接器家族，负责注册显存区间、经握手端口交换地址簿并执行单边批量读写；昇腾默认初始化 `ascend` 传输协议，由机型与 **CANN**（昇腾异构计算架构）选定底层链路（Atlas A2/A3 走 **ADXL**［Ascend Direct Transfer Library］或 **RDMA**［远程直接内存访问］，昇腾 950 对接 **HIXL**）。
- **NIXL（上游通用 KV 连接器）**：NVIDIA Inference Xfer Library 驱动的上游 `NixlConnector`，自带动态心跳租约（`30s / 5s / 20s`），多轮双向设备复用限定于 CUDA 路径（见 [PD 分离 NIXL 租约](pd-disaggregation.md#d-还在排队p-的块能保留多久nixl-租约)）。
- **HIXL（昇腾底层直连通信库）**：Huawei Xfer Library（见 [CANN 与 HCCL](cann-hccl.md)），位于连接器下方的物理点对点直连库底座，并非与 `MooncakeConnector` 平级的 vLLM 连接器。

## 连接器插在 vLLM 的哪几处？

**vLLM 把连接器接口分成调度侧（跟踪请求和块号）与 worker 侧（注册显存、后台线程直传）两半；同一个连接器类在调度进程与 worker 进程里各实例化一份，按 `KVConnectorRole` 只激活自己那一半。**

下面的跨进程蓝图把这两半与后台传输引擎拼成一张全景：上层虚线框展示调度侧 5 处钩子（①–③、⑦–⑧）及常驻挂起队列与源块超时记录；中层展示每卡 Worker 进程内的 3 处热路径钩子（④–⑥）、后台收发线程、Mooncake `TransferEngine` 与常驻显存地址簿（`GlobalTE` 注册表与 `base + block × stride` 换算）：

```wiki-diagram
file: mooncake-connector-hooks
```

| 挂载站点 | vLLM 询问连接器什么 | V1（整批拉） | Layerwise（逐层推） |
| --- | --- | --- | --- |
| ① 排队查找 | 远端能接上多少位置 | D：整段提示词（混合模型 $N>1$ 减 `1`）并标记异步加载 | 同左 |
| ② 分配块后 | 登记本请求分到的块 | D：记下待写入的目的块 | D：把目的块号与握手地址报给代理转交 P |
| ③④ 步前下发 | 打包清单交后台线程 | D：组装源/目的指针与各段字节长度数组 `length_list` 交接收线程批量读；P：登记上步押块超时 | D：登记等待；P：按 D 块号备好写目标 |
| ⑤ 每层注意力前后 | 逐层等待与发送 | 空操作 | P：本层算完后投入发送队列 |
| ⑥ 步末回报（对应上图 ⑥ ⑧） | 哪些请求收完/发完 | 两端各自调 `get_transfer_results` 汇总完成与超时请求并回报 | 仅 D 回报收完 |
| ⑦ 请求结束 | 源块是否立即归还 | P：延迟归还源块，交回源块号与地址 | P：不押块，立即归还 |

## 块号怎样变成地址：一次读取的算式

启动时，每张卡的传输引擎（每进程单例 `GlobalTE`）把各层 KV 显存段注册为允许对端单边访问的区域（每进程上限 **`256` 段**），并记录三个量：**起始地址 `base`、单块有效字节数 `bytes`、相邻两块间距 `stride`**。首次握手互换「地址簿」后，任一块号 $b$ 的显存地址直接算出：

$$\text{addr}(b) = \text{base} + b \times \text{stride}$$

以 `P` 起始地址 `5,000 KiB`、`D` 起始地址 `1,000 KiB`、`bytes = stride = 64 KiB`、`2` 块 × `3` 层 × `1` 份缓存为例：

| 单层一次读取换算（示意数） | 算式 | 结果 |
| --- | --- | --- |
| P 的 `7` 号块地址 / D 的 `3` 号块地址 | $5{,}000 + 7 \times 64$ / $1{,}000 + 3 \times 64$ | **5,448 KiB** / **1,192 KiB** |
| 离散段数（2 块 × 3 层 × 1 份） | $2 \times 3 \times 1$ | **6 段**（若块号连续且无页补齐可并成 **3 段**） |

若多类状态共用物理页存在页补齐，则 `stride > bytes`，连接器只搬有效 `bytes` 而跳过补齐灰区，但页补齐会打断相邻块合并。

## 两边 TP 不一样大时，谁来拼 KV 头？

**P 与 D 允许配置不同的 [TP（张量并行）](tensor-parallel.md)。要拼几份不看裸 TP 比，而看两端每卡实际持有的 KV 头数比 $r_{\text{head}}$：**

$$r_{\text{head}} = \frac{\min(\text{TP}_P,\; H_{\text{kv}})}{\min(\text{TP}_D,\; H_{\text{kv}})}$$

以 `8` 个 KV 头、`P = TP4`（每卡 `2` 头）、`D = TP2`（每卡 `4` 头）、单块每层 `64 KiB` 为例：$r_{\text{head}} = 4 \div 2 = \mathbf{2}$，D rank 0 从 P rank 0 与 rank 1 各读半块（`32 KiB`）再拼成 `64 KiB`。若换成 `P = TP16`、`D = TP8`，由于 `8` 个头超出后已跨卡复制，两端每卡均只持 `1` 头，$r_{\text{head}} = 1$（不能拿 `16 ÷ 8` 误算成 `2`）。下图汇总非对称 TP 拼头规则、`GQA + C8` 禁配阻断与连接器家族选型：

```wiki-diagram
file: mooncake-connector-fig-reshard-and-selector
```

- **V1 整批拉 vs Layerwise 逐层推**：V1 由 D 从多张 P 卡各读半块后在 D 本地重排；Layerwise 在 $r_{\text{head}} > 1$（或需要量化发送）时由 P 先交换重排再写出。
- **[MLA](mla.md)（多头潜在注意力）**：潜向量在 TP 组内逐卡复制，无需跨 TP 拼头（但若开启 **CP**［上下文并行］/ **PP**［流水线并行］仍需跨对应 rank 读）。
- **三条 `v0.30.0` 启动硬校验**：① 非 MLA 模型强制 `prefill_tp_size % decode_tp_size == 0` 且 D 端 `pp_size == 1`；② **`GQA`（分组查询注意力）+ `C8`（INT8 KV 量化）禁止配普通 `MooncakeConnector`**（P 侧 `bf16`［16 位脑浮点］裸拷给 D 侧 `int8` 会字节错读，须关 C8 或改用先量化再发送的 `MooncakeLayerwiseConnector`）；③ PD 分离或 KV 池同开 **DCP（解码上下文并行）> 1** 时，强制 `cp_kv_cache_interleave_size == block_size`。

## 完成通知：块什么时候放，请求什么时候算？

**V1 中 P 请求结束即移出运行队列，源块一直押到 D 集齐回报才还回块池；D 请求先占空目的块并挂在 `WAITING_FOR_REMOTE_KVS`，收完回报才回到就绪队列。** 无论 P 上押住的源块还是 D 上挂起的目的块，都不在运行队列里，因此**块池紧张时调度器抢占不到它们**——只能等 D 读完或 P 押块超时（`VLLM_MOONCAKE_ABORT_REQUEST_TIMEOUT`，默认 `480 s`；另有单次传输超时 `ASCEND_TRANSFER_TIMEOUT`，未设时按 RDMA 重试参数默认算得约 `33 s`）。

独立点对点 `MooncakeLayerwiseConnector` 在 P 端请求结束即归还块（不走请求级延迟还块，由 D 收到末层完成回调后才放行）；当它与外部池 `AscendStore` 组合共享物理槽时，则由组合连接器在物理槽层追加发送完成栅栏（见[逐层卸载双完成栅栏](kv-cache-layerwise-offload.md#同一块-p-端缓冲还要给-d-读什么时候才能换层)）。

## 整批拉与逐层推：省下的是哪段等待？

**在传输相同状态的前提下，逐层推（`MooncakeLayerwiseConnector`）把 D 分块挪到 P 开算之前，让前 $L-1$ 层的网络写出藏进 P 后续层的计算里；但 D 仍须等最后一层写完才开始解码。**

```wiki-diagram
file: mooncake-layerwise
```

以 `3` 层模型、每层计算 `1` 单位、传输 `0.5` 单位的理想流水线为例，整批拉（V1）三层到齐耗时 $3 \times 1 + 3 \times 0.5 = \mathbf{4.5}$ 单位，逐层推仅需 $3 \times 1 + 0.5 = \mathbf{3.5}$ 单位，理想隐藏前两层共 $T_{\text{saved}} = (3 - 1) \times 0.5 = \mathbf{1}$ 单位等待。代价是必须改配 **D-first 逐层代理**（`load_balance_proxy_layerwise_server_example.py`，代理先发 D 并设置 `do_remote_prefill = true`，让 D 先借好目的块再反调 P 开算；若在 P-first 普通代理上仅替换连接器名会导致逐层推送失效），且 P 每层都要等计算流事件完成后才提交网络写。

## KV 池里也用 Mooncake：按名字存取，不和某个对端配对

Mooncake 既提供点对点传输引擎，也提供分布式存储 **Mooncake Store**。昇腾外部缓存池 `AscendStoreConnector`（别名 `MooncakeConnectorStoreV1`）以它为后端，按内容指纹存取，不与特定 P/D 配对：

| 对比维度 | 点对点连接器（V1 / V2 / Layerwise / Hybrid） | 外部池连接器（`AscendStoreConnector`） | 上游 `MooncakeStoreConnector` |
| --- | --- | --- | --- |
| 通信对象 | 配对的确定 P 与 D 实例 | 共享分布式缓存池（存取互不感知） | 上游自有 Mooncake 共享池 |
| 定位方式 | 对端块号经地址簿换算显存地址 | 内容指纹哈希键 | `embedded`/`standalone-store` + `host:port` |
| 配置互换性 | 走 `--kv-transfer-config` 拓扑与握手端口 | 专属 JSON（布尔 `preferred_segment`、`enable_ssd_offload`） | 不可与昇腾 `MOONCAKE_CONFIG_PATH` JSON 互换（详辨见 [KV Pool](kv-pool.md#上游-mooncakestore池跟着推理进程还是独立持有)） |

## 先落到 D 的主机内存：D2RH 改了哪段等待？

常规直传要求 D 端准备好设备显存块。**D2RH（Device-to-Remote-Host，`MooncakeD2RHConnectorV1`）** 拆成两跳：**P 的 HBM → D 的主机 DRAM → D 的 HBM**。第一跳把完整交接状态拉进 D 宿主机内存后即通知 P 提前释放源块，不再让 P 干等 D 腾出显存；但请求必须等第二跳本机 H2D 搬入显存后才能开算（主机已命中 ≠ 设备可计算），同时多耗 D 端主机内存与第二跳带宽。

## V2 的“接收完成”，是否代表读成功？

下图并排呈现三件事：顶栏是 `addr(b) = base + b × stride` 地址条带与连续段合并，中栏把 `MooncakeConnectorV2` 三条独立事件拆成三条泳道，底栏补充 D2RH 两跳解耦：

```wiki-diagram
file: mooncake-connector-fig-addr-and-completion
```

**完成读取尝试、通知 P 放块、D 判定能否开算，对应三个不同的时刻。** `v0.30.0` 起 V2（`MooncakePullConnector`）将 `finished_recving` 与 `failed_recving` 分离上报：D 调度侧汇合各卡结果后，**无论成败都发请求级释放通知让 P 回收源块**（若通知丢失，`v0.30.0` 沿用 `480 s` 超时兜底，`v0.34.0` / `main` 新增 `kv_lease_duration` 默认 `120 s` 动态心跳租约）；只有 `failed_recving` 为空时 D 才放行解码，否则按 `kv_load_failure_policy`（默认 `fail` 报错，允许时才重算）处置。

### V2 拉取粒度：`pull_transfer_mode="request"` vs `"batch"` 的队头屏障账

在 `v0.30.0` 与 `v0.32.0rc` 中，V2 拉取线程按对端 P 引擎整批汇总 `READ` 传输并同步等待该批全部完成；从 `v0.34.0` 与 `main` 起，D 端可在 `kv_connector_extra_config` 中通过 `pull_transfer_mode` 切换 **`"request"`（默认，逐请求独立完成）** 与 **`"batch"`（按对端批次聚合等待）**。一旦同批混入一条超长提示词，`"batch"` 模式会在拉取收口制造明显的队头屏障（Head-of-Line Barrier）。设同一步有 `4` 条请求并行从同一 P 实例拉取 KV，单条传输耗时分别为 $t = (2,\; 3,\; 4,\; 40)\text{ ms}$（教学示意）：

$$\bar{t}_{\text{request}} = \frac{2 + 3 + 4 + 40}{4} = 12.25\text{ ms}, \qquad \bar{t}_{\text{batch}} = \max_i t_i = 40\text{ ms}$$

| 拉取模式（教学示意：同批 4 条传输耗时 `2 / 3 / 4 / 40 ms`） | 最短请求放行时刻 | 批内平均等待耗时 | 相对 `"request"` 放大倍数与短请求惩罚 |
| --- | ---: | ---: | --- |
| **`pull_transfer_mode = "request"`（`v0.34.0+` 默认）** | **`2 ms`** | **`12.25 ms`** | `1.00×`；短请求各自完成即放行解码，零队头阻塞 |
| **`pull_transfer_mode = "batch"`** | **`40 ms`** | **`40.00 ms`** | **`3.27×`**；`2 ms` 短请求被迫多等 **`+38 ms`** 纯屏障空等 |

长短提示词混跑场景务必保持默认的 `"request"` 模式；仅在长度高度齐整、且需压缩单边调用次数时才评估 `"batch"` 模式并对照真实 P99 TTFT。

## 真机实测：Ascend 910B3 上 ADXL 传输剖面与两份报错标本

在单机八卡 `Ascend 910B3`（`CANN 9.1.0`、`vllm-ascend 0.30.0`、`MooncakeConnectorV1` + ADXL `AscendDirectTransport`，均匀 `262`-tok 输入 / `128`-tok 输出）上，实测日志逐字节验证了地址段算式与报错校验（完整端到端压测见 [PD 分离真机实测](pd-disaggregation.md#真机实测ascend-910b3-上短输入-pd-首词放大与-eager-组合劣化) 与 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）：

```wiki-diagram
file: pd-fig-910b3-short-prompt-and-eager-trap
```

| 观测维度（`Ascend 910B3`，`MooncakeConnectorV1` ADXL，`262`-tok 输入） | `Qwen3-8B` `2P2D`（`TP=2`） | `Qwen3-30B-A3B` `4P4D`（`TP=4+EP=4`［专家并行］） |
| --- | --- | --- |
| 每请求单 rank 离散地址段与载荷 | **`216` 段**（`3` 块 × `36` 层 × K/V），**`27 MiB/rank`**（`28,311,552 B`） | 按 `48` 层与 `TP=4` 切分，四 rank 并行拉取 |
| `c=1` `batch_transfer_sync_read` 并行耗时 | `207.49 / 346.74 ms`（两 rank） | `11.38 / 16.64 / 15.42 / 16.45 ms`（最慢 **`16.64 ms`**） |
| `c=16` 最慢 rank 传输中位数 / 回退告警行数 | `115.04 ms` / `4,991` 行 | `11.43 ms` / `19,941` 行 |

实测读出三条直接结论：① `262` token 占 `3` 个 128-token 块 × `36` 层 × K/V 严格等于 `216` 段、`27 MiB/rank`，多 rank 并行读取不可相加；② `30B c=1` 最慢 rank 仅 `16.64 ms`，净增的 `+396.97 ms` 首词延迟与后 `127` 步 `+29.20 s` 劣化来自两跳代理、ADXL endpoint 回退告警与 `--enforce-eager` 组合变量，而非纯网络传输；③ 两份真机配置报错标本——**`err1`**（`prefill_tp_size=2, decode_tp_size=4` 命中 `ascend_config.py` 抛 Pydantic［Python 配置校验库］`ValidationError`）与 **`err2`**（`MooncakeConnectorV2 + kv_both` 命中 `base_worker.py` 抛 `ValueError`）均已实机复现。需要说明的是，跨机以太网 RDMA（RoCE）、`MooncakeLayerwiseConnector` 逐层推实测加速比、V2 `failed_recving → recompute` 故障注入与 `MooncakeD2RHConnectorV1` 两跳在集群下的端到端时延拆解目前均暂无本站 `Ascend 910B3` 真机实测，上文地址算式、头比与 3 层省 `1` 单位均为公式推导与教学示意。

> **双机 16 卡异构混合模型专项对照**：`GLM-5.3-Flash` 1P1D 下 R1 full 组 `63.75 MiB`（TP8 复制）、34 层 KDA `18.2 MiB/卡`（按头切分、跳过补齐）、`24` 段显存注册与旧 Layerwise 单层多缓存名断言，已独立归档至 [GLM-5.3-Flash 分册五：双机硬拆 1P1D 与 Mooncake 五组状态交接账](glm-5-3-flash-pd-and-offload.md#双机硬拆-1p1d-与-mooncake-五组状态交接账)。

## 开箱启动配方（单机 1P1D 示例）

以下给出 `v0.30.0` 下在单机两张昇腾卡上起 `1P1D`（`Qwen3-8B`、`TP=1`、`MooncakeConnectorV1`）的最小复制即跑命令（注意此处为双卡最小可跑 `TP=1` 配方，上述 `262`-tok 示例单卡传输量为 `54 MiB/rank`，而非上节 `2P2D` `TP=2` 实测下的 `27 MiB/rank`）。P 与 D 须分配独立卡号、服务端口与握手基址 `kv_port`；长序列或高并发可按需调大 `VLLM_MOONCAKE_ABORT_REQUEST_TIMEOUT`（旧版曾名 `VLLM_MOONCAKE_CONNECTOR_TIMEOUT`），但调大后若 D 节点意外宕机，P 端孤立源块也会延迟更久才释放。

**1. 启动 Prefill 实例（卡 0，`kv_role: kv_producer`）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export HCCL_IF_IP=192.0.0.1
export GLOO_SOCKET_IFNAME=eth0
export TP_SOCKET_IFNAME=eth0
vllm serve /path/to/Qwen3-8B \
  --host 0.0.0.0 \
  --port 13700 \
  --no-enable-prefix-caching \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85 \
  --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_producer","kv_port":"30000","kv_connector_extra_config":{"prefill":{"dp_size":1,"tp_size":1},"decode":{"dp_size":1,"tp_size":1}}}'
```

**2. 启动 Decode 实例（卡 1，`kv_role: kv_consumer`）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=1
export HCCL_IF_IP=192.0.0.1
export GLOO_SOCKET_IFNAME=eth0
export TP_SOCKET_IFNAME=eth0
vllm serve /path/to/Qwen3-8B \
  --host 0.0.0.0 \
  --port 13701 \
  --no-enable-prefix-caching \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85 \
  --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer","kv_port":"30100","kv_connector_extra_config":{"prefill":{"dp_size":1,"tp_size":1},"decode":{"dp_size":1,"tp_size":1}}}'
```

- **为什么这样配**：同机两实例必须错开 `ASCEND_RT_VISIBLE_DEVICES`、`--port` 与 `kv_port`（`30000` vs `30100`）；`--gpu-memory-utilization 0.85` 留足录图与 ADXL 注册余量（`910B3` 实测 `0.90` 在录图期易 OOM）；`kv_role` 严禁写 `kv_both`。如需切其他连接器，将 `kv_connector` 替换为 `MooncakeConnectorV2` / `MooncakeLayerwiseConnector` / `MooncakeD2RHConnectorV1`，并按连接器协议匹配前端代理调用顺序：
  - **P-first 连接器（`MooncakeConnectorV1` / `MooncakeConnectorV2` / `MooncakeD2RHConnectorV1`）**：由常规前端代理把请求先发 `13700`（P）再转 `13701`（D）；其中 **GQA 模型如 `Qwen3-8B` 切 `MooncakeConnectorV2` 时，必须在 P/D 双端一致导出 `export VLLM_KV_CACHE_LAYOUT=LBHNC` 或 `HND`** 以避开默认非连续视图报错，且单机多实例同样须显式错开 `kv_port`（省略时 V2 默认均落回 `14579`，不会随 `--port` 自动偏移；升级至 `v0.34.0+` 使用 V2 时另须在 P/D 两侧配一致的 `kv_lease_duration`）。
  - **D-first 逐层连接器（`MooncakeLayerwiseConnector`）**：不能只改连接器名，也不走先发 `13700` 再转 `13701` 的常规代理；必须同步改用逐层代理 `load_balance_proxy_layerwise_server_example.py`，把请求先发 `13701`（D）预留块槽，再由 D 带 `do_remote_prefill=true` 触发 `13700`（P）逐层回推（代理机制与版本差异见文末「对照源码 · [版本差异](#版本差异)」与[PD 分离](pd-disaggregation.md)）。

## 一次交接什么时候才算完成

启动期 `register_kv_caches()`（底层调用传输引擎的 `register_memory`）只授权对端访问本地注册过的显存区间，本身并不发起数据搬运；请求到来后，一次交接按层、缓存份数和连续块段拆成多段批量提交（如上节 `TP=2` 下 `Qwen3-8B` 3 块对应 216 段），逐层推则须等最后一层写完并回调确认，D 才放行解码。P 侧延迟归还源块的请求已移出运行队列，池满时调度器无法抢占回收，排查押块需看 D 回报与超时回收日志。

## 怎样排查跨实例交接失败

若模型带递推状态组，V1 也能处理。昇腾同时保留了混合连接器 `MooncakeHybridConnector`（面向同时衔接多种 KV/传输路径的兼容入口），改用它时须额外确认 P/D 两端 TP 相等；旧版迁移或双端版本混跑时也须确认两端的连接器类名与协议字段一致。

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **非 MLA TP 整除与 D 端 `PP=1`** | 非 MLA 强检 `prefill_tp_size % decode_tp_size == 0`；V1/Hybrid 强检 D 端 `pp_size == 1` | 启动立即抛 Pydantic `ValidationError` 或 `AssertionError`（910B3 `err1` 实证） |
| **`GQA + C8` 禁用普通 `MooncakeConnector`** | P 端 `bf16` 与 D 端 `int8` 裸拷会字节错读 | 启动抛 `ValueError`；关 C8 或改用先量化再发送的 `MooncakeLayerwiseConnector` |
| **`kv_both` 配 V1 静默卡死 / 配 V2 报错** | V1 按字符串选线程导致永无完成上报；V2 强制单一角色 | 910B3 `err2` 实证 V2 抛 `ValueError`；P/D 严禁写 `kv_both` |
| **GQA 切 `MooncakeConnectorV2` 漏配布局或端口** | GQA 模型配 V2 仅支持 `LBHNC` 或 `HND` 布局；省略 `kv_port` 时 V2 默认均落 `14579` 不随 `--port` 偏移 | 触发 KV 布局不兼容报错或同机端口冲突；P/D 双端须一致导出 `VLLM_KV_CACHE_LAYOUT=LBHNC`（或 `HND`）并显式错开 `kv_port` |
| **单进程显存登记段数上限 `256`** | `MAX_HCCL_REGISTER_REGIONS = 256` | 碎片化 KV 超限启动抛 `RuntimeError`；须合并底层分配区间 |
| **`DCP > 1` 交错块长必须对齐** | PD 分离或 KV 池同开 `DCP > 1` 时强检 `cp_kv_cache_interleave_size == block_size` | 不等启动直接触发 `AssertionError` |
| **两道超时与 V2 心跳租约混淆** | 单次传输超时默认约 `33 s`（`ASCEND_TRANSFER_TIMEOUT`）；P 押块超时默认 `480 s`；`v0.34.0+` V2 新增 `120 s` 心跳租约且要求 P/D 一致 | 升级 `v0.34.0+` 须两端对齐 `kv_lease_duration`（`>= 6` 整数） |

## 对照源码

### 源码位置

本节汇总 `v0.30.0` 主基线（`vllm-ascend@c09d3e20`）中对应连接器注册、双角色钩子、启动硬校验与真机传输剖面的入口（`v0.30.0` 到 `main` 的 V2 `MooncakeSFACompatibleConnector`、`MooncakePushConnector` 与 `120 s` 动态心跳租约演进见上方版本切片）：

- **官方设计、教程与 910B3 实测**：P/D 连接器设计与协议流见设计文档[S1]；单机 1P1D 启动配方与 `VLLM_MOONCAKE_ABORT_REQUEST_TIMEOUT` 说明见单机教程[S2]；逐层推送适配与优化说明见逐层指南[S3]；`Ascend 910B3` 上 `216` 段 / `27 MiB/rank` 读取剖面与 `err1` / `err2` 实机报错标本见实测快照[M17]。
- **核心连接器、校验与超时（`v0.30.0`）**：注册表见 `kv_transfer/__init__.py`[C4]；V1 超时追踪、批量读取、混合截断与 D 端 `PP=1` 校验见 `mooncake_connector.py`[C5][C7]；TP 整除与 `GQA + C8` 拦截见 `ascend_config.py`[C9]；`DCP` 交错对齐见 `platform.py`[C11]；V2 路由、单角色守卫与 `failed_recving` 上报见 `mooncake/{connector,base_worker,pull_scheduler}.py`[C12]；V2 早期批级拉取见 `v0.30.0` `pull_worker.py`[C18]，`v0.34.0+` / `main` 的 `pull_transfer_mode="request"|"batch"` 独立逐请求拉取路径见 `main` `pull_worker.py`[C19][C20]；逐层推送入口与 `256` 段上限 / `33 s` 传输超时算式见 `mooncake_layerwise_connector.py` 与 `utils/utils.py`[C15][C16]。
- **推导与待核边界**：`5,448 / 1,192 KiB` 地址算式、`TP4 → TP2` `r_head = 2`、3 层流水线省 `1` 单位、`2/3/4/40 ms` 队头屏障账（`12.25 vs 40 ms`）及 `Qwen3-8B` `3 × 36 × 2 = 216` 段均为公式严格推导[D]，`64 KiB` / `1` 单位耗时为教学设定[A]；跨机 RoCE、Layerwise 逐层推加速比、V2 故障注入触发 `failed_recving → recompute` 与 D2RH 两跳在集群的实测时延拆解尚无本站 910B3 真机实测数据[I]。
