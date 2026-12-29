---
id: epd-disaggregation
title: EPD 分离（多模态编码器 / Prefill / Decode 三池解耦）：ECConnector 缓存交接与独立扩缩
type: feature
origin: direct
legacyAnchors:
  ecconnector-双角色抽象与三代连接器演进: ECConnector 双角色抽象与连接器选型
  e-池为什么远比-pd-省卡一笔跨节点传输账单: E 池为什么远比 P/D 省卡：跨节点传输体量核算
  部署时的关键限制与配置红线: 三池联调时如何追踪同一条请求
  常见误解: 三池联调时如何追踪同一条请求
  生产边界与防坑速查表: 三池联调时如何追踪同一条请求
  部署约束与排错核对: 三池联调时如何追踪同一条请求
summary: >-
  把看图、读提示词和逐词回答分给三组机器。图片变多时，就能单独增加负责看图的机器，代价是要把图片编码结果传给下一组。
aliases:
  - EPD
  - EPD 分离
  - EPD Disaggregation
  - E+PD
  - E+P+D
  - EC
  - Disaggregated-encoder
  - 分离式编码器
  - 编码器分离
  - E 实例
  - E 节点
  - ec_transfer_config
  - ec_role
  - ECConnector
  - MMEncoderModelRunner
  - ECExampleConnector
  - ECMemcacheConnector
  - AscendECMooncakeConnector
  - Score Encoder Cache Manager
  - disagg_epd_proxy
  - encoder cache
  - EC 连接器
chapters:
  - '18'
order: 25
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/epd_disaggregation.md#L1-L65'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/epd_disaggregation.md#L726-L748'
  - 'vllm@62d4bc3c:vllm/distributed/ec_transfer/ec_connector/base.py#L49-L90'
  - 'vllm@62d4bc3c:vllm/distributed/ec_transfer/ec_connector/example_connector.py#L50-L65'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L843-L857'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L682-L692'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/ec_transfer/ec_memcache_connector.py#L49-L149'
  - 'vllm-ascend@4fdaeb39:examples/disaggregated_encoder/disagg_1e1pd_example.sh#L86-L140'
  - 'vllm-ascend@4fdaeb39:examples/disaggregated_encoder/disagg_epd_proxy.py#L103-L321'
  - 'vllm-ascend@4fdaeb39:examples/disaggregated_encoder/disagg_epd_proxy.py#L402-L721'
  - 'vllm@62d4bc3c:vllm/v1/core/encoder_cache_manager.py#L259-L319'
  - 'https://github.com/vllm-project/vllm/blob/c2cc003c5b644095cabcd5212d2967546ce344f8/vllm/distributed/ec_transfer/ec_events.py#L24-L39'
  - 'https://docs.vllm.ai/en/latest/features/disagg_encoder/'
  - 'vllm@62d4bc3c:vllm/v1/worker/mm_encoder_model_runner.py#L123-L175'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/ec_transfer/__init__.py#L20-L45'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/ec_transfer/ec_connector/mooncake/connector.py#L17-L47'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/ec_transfer/ec_connector/mooncake/async_store_get.py#L91-L148'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1051-L1059'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: pd-disaggregation
    kind: builds-on
    note: 先理解 Prefill 与 Decode 分离及两池交接 KV 的基本原理，再把视觉编码器抽离为第三池 E
  - to: pd-disaggregation
    kind: variant-of
    note: 在 P/D 两池解耦基础上进一步将多模态视觉编码器拆为独立 E 池，经 ECConnector 跨进程复用视觉嵌入
  - to: multimodal-inference
    kind: builds-on
    note: 掌握单实例内 ViT 视觉编码、占位覆写与编码缓存概念，才能看懂跨进程 EC 缓存交接在传什么
  - to: mooncake-connector
    kind: builds-on
    note: 完整 E/P/D 三池部署中，P→D 段由 MooncakeLayerwise 逐层推 KV，E→P 段也可对接 Mooncake EC 底座
  - to: ucm
    kind: alternative-to
    note: 外部集中式缓存（如 UCM / Memcache）同样可作为跨实例复用编码嵌入的共享存储层
contradicts: []
updated: '2026-12-28'
---

在 [PD 分离](pd-disaggregation.md)把语言预填充（P 节点）与解码（D 节点）拆开之后，多模态推理还留着一段计算特征截然不同的前置环节——提取图像、视频或音频特征的编码器。EPD 分离（Encoder–Prefill–Decode Disaggregation）把这段多模态编码器进一步拆为独立 E 节点池：E 节点算出的编码器输出张量（Encoder Cache，简称 EC）经跨实例连接器 `ECConnector`（EC 连接器）交给后续的 Prefill（P 节点）或混合 PD 实例继续语言推理，使编码、语言预填充与语言解码三段各自独立配卡和扩缩容，直接化解单实例[多模态推理](multimodal-inference.md)在高并发混跑集群里的三重资源错配：

- **权重与并行错配**：视觉编码器（**ViT**，Vision Transformer）权重只有几百 MB 到 `1 GiB`，却被迫跟着 32B/72B 语言主干开高倍 **TP**（张量并行）/ **EP**（专家并行），占满整组高端 NPU。
- **跨模态阻塞**：多张高分辨率图片突发涌入时，会堵住同实例里的纯文本请求，拉高引擎首词延迟 **TTFT**（Time To First Token）。
- **编码缓存无法跨进程复用**：单实例内置的 `EncoderCacheManager`（保留与淘汰规则见[多模态编码器缓存](multimodal-encoder-cache.md#encodercachemanager-如何独立于文本-prefix-caching-复用特征)）只管本进程内存，同一张热门底图打到不同实例只能反复重算。

```wiki-diagram
file: epd-plate-three-pool-cutaway
```

## E / P / D 三池怎样接力：多模态经 E 预编码，纯文本直通旁路

```wiki-diagram
file: epd-fig-three-pool
```

EPD 支持两种渐进部署形态：**两池轻量形态（`E + PD`）**（仅把视觉编码拆给独立 E 池、语言侧维持混部，代理将 `--prefill-servers-urls` 设为 `"disable"` 即可先落地）与**三池完整形态（`E + P + D`）**（待长文与并发上量后，再将语言侧拆成 P、D 两池）。以 `examples/disaggregated_encoder/disagg_epd_proxy.py` 中的均衡代理为例，一条请求的完整流转清晰分叉：

1. **代理判流与选池**：收到 `/v1/chat/completions` 请求后调用 `has_mm_input` 检查内容项（示例代理识别 `image_url`、`audio_url` 与 `input_audio`；纯文本或仅含 `video_url` 的请求不进 E 池），并按**最小活跃 token 优先队列**选池。纯文本请求彻底绕过 E 池直达 P → D，不再受视觉编码排队阻塞。
2. **E 池（`ec_role = "ec_producer"`）极简执行与早退**：代理先发预编码请求（`fanout_encoder_primer`）给 E 实例。在 MRV2 下，`is_mm_encoder_only` 为真时，工作进程选择专用的 `MMEncoderModelRunner`。它调用 `model_state.execute_mm_encoder` 计算视觉嵌入，随空的语言模型输出返回 EC 传输结果，不跑语言主干前向、也不分配大块 LLM KV cache。因此官方脚本把 E 节点显存水位压到 `--gpu-memory-utilization 0.01`，同时把 `--max-num-batched-tokens` 拉高到 `114,688` 吞吐多图批（至于启动期是否跳过加载语言主干权重，另看只跑编码器模式与模型组件标记，见 [PD 分离页的 EPD 边界](pd-disaggregation.md#带图像的请求再把编码器分出去epd)）。
3. **P 池（`ec_role = "ec_consumer"`）拉取嵌入完成语言 Prefill**：E 端确认写完后，代理携带父请求的 `x-request-id` 将请求转给 P（或 PD）实例。P 端调度器按内容哈希 `mm_hash` 发现命中后跳过本地 ViT，由 Worker 拉回视觉嵌入填入 `encoder_cache` 完成语言预填充。
4. **D 池（`kv_role = "kv_consumer"`）承接 KV 稳态解码**：三池形态下，P 与 D 经 `MooncakeLayerwiseConnector`（见 [Mooncake 连接器](mooncake-connector.md)）逐层把 KV cache 推给 D（必须搭配 D-first 逐层代理握手，先由 D 分配目的块并设 `do_remote_prefill = true`，再借 **Metaserver**［元数据协调服务］反向触发远端 P 逐层写出），D 端专注逐词吐出压低字间延迟 **ITL**（Inter-Token Latency）。

## E 池为什么远比 P/D 省卡：跨节点传输体量核算

先用标准教学 ViT 标尺（一张 `448 × 448` 图像，`patch_size = 14`、$2 \times 2$ 合并后得 `256` 个视觉 token、不含额外多层融合特征，语言隐维 $D_{\text{llm}} = 4{,}096$、**BF16**［16 位脑浮点，每元素 `2 B`］）对照 `36` 层 GQA 语言主干（同 `Qwen3-8B` 每词 `144 KiB` KV 规格），看清 E→P 与 P→D 的量级差：

| 交接内容与阶段 | 典型单图载荷体积（教学 ViT `256` 视觉 token，BF16） | 与 P→D 传递 KV cache 的体量对照 |
| --- | --- | --- |
| **E → P 交接视觉嵌入（Encoder Cache）** | $256 \times 4{,}096 \times 2\text{ B} = \mathbf{2\text{ MiB}}$ | 仅单张二维嵌入矩阵，**无层数乘数 $L$**；16 帧视频（`4,096` token）也仅 `32 MiB` |
| **P → D 交接历史 KV（36 层 GQA［分组查询注意力］主干）** | $256 \times 36 \times 2 \times (8 \times 128) \times 2\text{ B} = \mathbf{36\text{ MiB}}$ | 随层数 $L$ 放大（`18×`）；文本 + 视觉达 `32K` 时整请求 KV 高达 **`4.5 GiB`** |

> **真实 `Qwen3-VL-8B` 架构补充**：实际 `Qwen3-VL-8B` 采用 `patch_size = 16` + $2 \times 2$ 合并（`448 × 448` 对应 `(448/32)² = 196` 个视觉 token），并在主视觉嵌入之外附带 `3` 路 DeepStack 深层视觉特征，单图 EC 载荷为 $196 \times (1 + 3) \times 4{,}096 \times 2\text{ B} = \mathbf{6.125\text{ MiB}}$；即便计入 DeepStack，仍远小于同 `196` 词在 `36` 层 GQA 上的 `27.56 MiB`（`4.5×`）及长文整请求数 GiB 的 P→D KV 传输量。

**E → P 的嵌入传输量通常比 P → D 的 KV 传输量小 1–2 个量级。** 用几 MiB 网络载荷换取将轻量 ViT 拆到少量专用 E 卡弹性扩缩，并跨进程复用热门底图嵌入，在多图高并发业务里极具性价比。注意 `--gpu-memory-utilization 0.01` 的作用只是抑制 E 节点预分配用不到的 LLM KV cache 块池（把显存让给 ViT 权重与高并发视觉批激活），并非说 E 节点整卡总显存占用只有 P/D 的 `1/90`。

## `ECConnector` 双角色抽象与连接器选型

跨进程交接视觉嵌入由上游 `ECConnectorBase` 抽象统一承接，并在进程间拆成**控制面（`ECConnectorRole.SCHEDULER`，不占显存）**与**数据面（`ECConnectorRole.WORKER`，NPU 读写）**两半：

```wiki-diagram
file: epd-fig-ec-connector
```

1. **Scheduler 角色**：调用 `check_caches_exist()` / `ensure_cache_available()` 按 `mm_hash` 核验远端是否已存好嵌入，在 `update_state_after_alloc()` 登记加载或保存清单并经 `ECConnectorMetadata` 下发给 Worker。
2. **Worker 角色**：P/PD 端调 `start_load_ec()` 将嵌入拉入 `encoder_cache`；E 端算完 ViT 后执行保存并由 `wait_for_save()` 确保落稳。

三者职责互不替代：单实例内 `EncoderCacheManager`（含昇腾 `ScoreEncoderCacheManager`）管单进程留存淘汰，`ECConnector` 管跨实例/主机编码特征搬运，语言层 `KVConnector` 管 P→D 各层注意力与递推历史。在 `vllm-ascend` 中，`ECConnector` 可按数据放在哪里来选择：

| 连接器实现 | 适用定位与底层介质 | 核心机制与配置要点 |
| --- | --- | --- |
| **`ECExampleConnector`**（上游内置） | 功能验证、单机或共享文件系统小集群 | 按 `shared_storage_path` 将嵌入存成 `safetensors`（安全张量文件）；配对 `ec_producer` / `ec_consumer` |
| **`ECMemcacheConnector`** | 多实例高速共享内存池（`MemcacheBackend`） | 支持 `ec_both` 共享模式（命中 `mm_hash` 即跳 ViT）；Worker 预分配并 `register_buffer` 注册定长 NPU 接收缓冲 `_recv_buffer`（`recv_buffer_tokens` 默认 **`8,192`**，硬检落在 `[2048, max_num_batched_tokens]`） |
| **`ECCPUConnector`** | 同机进程共享主机内存 | 昇腾注册为 `AscendECCPUConnector`，用共享映射交换嵌入 |
| **`ECMooncakeConnector`** | 跨机传输，可与 PD 共用 Mooncake 底座 | 昇腾注册为 `AscendECMooncakeConnector`，分别接入昇腾调度端和工作端。跨编码器复用时由 `AsyncStoreGetExecutor` 异步读取 Store |

### 编码缓存事件生命周期（`ECStored` / `ECRemoved` / `AllECCleared`）与过期路由惩罚

跨实例缓存感知路由最大的隐患，是**路由器本地索引与后端真实缓存脱节**：某张热门底图已被后端按 FIFO / 评分策略悄然驱逐，但路由器还以为它留在原实例，结果把新请求持续引向一台“空壳热节点”。在两个锁定版本之后的社区实现中，vLLM 沿袭 KV 缓存事件体系引入了 `--ec-events-config`，通过 ZeroMQ（默认 `tcp://*:6558`）按批（`ECEventBatch`）向上游路由器广播三类编码缓存生命周期事件——本地设备（`"GPU"`）事件由 `encoder_cache_manager.py` 产生，再由 `scheduler.py` 与可选的远端连接器 `ECConnectorBase.take_events()`（基类默认返回空元组 `()`）汇总后统一外发：

- **`ECStored(mm_hashes, medium)`**：编码结果写入本地设备（`"GPU"`）或主机卸载层（`"CPU"`）后触发，通知路由器登记该副本的 `mm_hash` 归属。
- **`ECRemoved(mm_hashes, medium)`**：条目因显存压力或淘汰策略被逐出时触发，路由器立刻将其从热表摘除。
- **`AllECCleared()`**：模型权重更新或整池重置时广播，一次性清空所有介质层的路由缓存索引，避免把旧版权重算出的视觉嵌入喂给新版语言模型。

沿用上节单张 `448 × 448` 图像（`256` 视觉 token、`2 MiB` 嵌入），设一次路由查表跳耗时 $t_{\text{hop}} = 1.0\text{ ms}$、缓存直拉耗时 $t_{\text{xfer}} = 0.5\text{ ms}$、冷重跑 ViT 耗时 $t_{\text{vit}} = 18.0\text{ ms}$（教学示意）：

| 路由同步状态（教学示意：单图 `256` 视觉 token，`2 MiB`） | 实际经历链路与算式 | 图像编码段耗时 |
| --- | --- | ---: |
| **订阅 `ECStored` / `ECRemoved` 实时命中** | 命中存活副本：$1.0 + 0.5\text{ ms}$ | **`1.5 ms`** |
| **未订阅 `ECRemoved`（路由到已静默驱逐副本）** | 假命中查空 + 本地冷跑 ViT：$1.0 + 18.0\text{ ms}$ | **`19.0 ms`**（**`+17.5 ms` / `12.7×`**） |

当高并发多图场景下缓存周转极快时，缺少 `ECRemoved` 实时失效通知会让前缀/媒体亲和路由退化为“定向制造冷未命中”，进而拉高整体 P99 TTFT。

## 三池联调时如何追踪同一条请求

先发一条带图片的请求。代理沿用传入的 `x-request-id`，没有这个头时会生成 UUID。默认单路转发时，E、P、D 可按同一 ID 查日志。若代理把图片分发给多个 E 实例，E 子请求的 ID 为 `<父 ID>:<序号>:<6 位随机十六进制数>`，P、D 仍用父 ID。此时按父 ID 前缀找齐各路。若 E 没收到请求，先查输入类型和分流。若 E 已写完而 P 未命中，再比对缓存键和连接器配置。

| 检查位置 | 三池配置与限制（`v0.34.0`） | 现象与处理 |
| --- | --- | --- |
| **Mooncake 编码池扩容** | 每个生产实例要求 `TP=PP=DP=1` | 通过增加独立 E 实例扩容，分别核算模型、EC 池和 Store 的容量 |
| **E 端水位和日志追踪** | 示例在 E 端使用 `--gpu-memory-utilization 0.01`、`--no-enable-prefix-caching`，可加 `--enable-request-id-headers` 方便核对响应头 | 水位过高会浪费显存。客户端未提供请求 ID 时，从代理日志找生成的父 ID |
| **`recv_buffer_tokens` 越界** | `ECMemcacheConnector` 在 `_get_recv_buffer_tokens` 中硬检 `2048 <= recv_buffer_tokens <= max_num_batched_tokens`（默认 `8192`） | 传入非整数或越界值（如 `512`）在启动期直接抛 `ValueError` |
| **示例代理对视频输入未分流** | `disagg_epd_proxy.py` 的 `has_mm_input` 仅检测 `image_url` / `audio_url` / `input_audio` | 仅含 `video_url` 的请求不会被示例代理路由到 E 池，生产须按业务扩展判流 |
| **三池模式叠加 PD 约束** | 展开为 `E + P + D` 时，P→D 段完整继承 [Mooncake 连接器](mooncake-connector.md) 的切分与对齐规则 | 须同时满足非 MLA `TP_P % TP_D == 0`、单角色等 PD 约束 |
| **代理会话未就绪即接流量** | `disagg_epd_proxy` 未完成 `decode_session` 初始化时收到请求 | 返回 HTTP `500`（`Decode session not initialized`）；启动探针就绪后再切流量 |

## 对照源码

### 怎么开与核验要点

- **快速验证 `1E + 1PD`（`ECExampleConnector`）**：E 节点加 `--gpu-memory-utilization 0.01 --no-enable-prefix-caching --enable-request-id-headers --enforce-eager`，配 `--ec-transfer-config '{"ec_connector":"ECExampleConnector","ec_role":"ec_producer","ec_connector_extra_config":{"shared_storage_path":"/tmp/ec_cache"}}'`；PD 节点改为 `ec_consumer` 并由 `disagg_epd_proxy.py` 串联。
- **`v0.34.0` 多实例 Memcache 共享缓存（`ECMemcacheConnector`）**：

```json
{
  "ec_connector": "ECMemcacheConnector",
  "ec_connector_module_path": "vllm_ascend.distributed.ec_transfer.ec_memcache_connector",
  "ec_role": "ec_both",
  "ec_connector_extra_config": { "recv_buffer_tokens": 8192 }
}
```

### 源码位置

- **官方指南与体量推导**：EPD 三大收益与 `1E+1PD` / `1E+1P+1D` 部署要点及生产端并行限制见 `epd_disaggregation.md`[S1][S2]；教学 ViT 单图 `256` 视觉 token（`2 MiB`）与 `Qwen3-VL-8B`（`patch=16, merge=2` + `3` 路 DeepStack、`196` token / `6.125 MiB`）对照 36 层 GQA KV（`36 MiB` / `27.56 MiB` / `4.5 GiB`）按形状与字节宽直接推导[D]。
- **上游 `ECConnector` 与调度钩子**：`ECConnectorRole` / `ECConnectorMetadata` / `ECConnectorBase` 见 `ec_connector/base.py`[C3]；示例共享盘连接器见 `example_connector.py`[C4]；调度器核验远端编码缓存就绪见 `scheduler.py`[C5]。
- **昇腾 E 节点早退、`ECMemcacheConnector` 与示例代理（`v0.34.0`）**：执行器分流与只编码返回见[C6][C14]，连接器覆盖、Mooncake 双角色、异步读取和服务启动见[C15][C16][C17][C18]；`ECMemcacheConnector` 接收缓冲区间校验与 `register_buffer` 见 `ec_memcache_connector.py`[C7]；`1E+1PD` 启动脚本与 `disagg_epd_proxy.py` 判流/三跳转发见官方示例[C8][C9][C10]。
- **编码缓存事件与上游进展**：基线的本地编码缓存回收主链见 `encoder_cache_manager.py`[C11]；`ECStored` / `ECRemoved` / `AllECCleared` 编码缓存事件流属 `65ada0c4` 之后的上游社区新增（commit `c2cc003c`），见 `ec_events.py` 与官方分离编码器文档[S12][S13]；`1.5 ms vs 19.0 ms` 过期路由驱逐惩罚为教学设定与算式推导[A][D]。
- **待核边界**：跨机多节点高并发图文混跑下，`ECMemcacheConnector` 与 `AscendECMooncakeConnector` 在不同图像分辨率与缓存命中率下的端到端 TTFT 收益及 E/P/D 最优配比尚缺实机压测[I]。
