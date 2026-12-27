---
id: multimodal-encoder-cache
title: 多模态视觉编码与特征缓存：ViT 分块图捕获与 EncoderCacheManager
type: feature
origin: direct
legacyAnchors:
  常见误解: 缓存与视觉图配置边界核对
  生产边界与防坑速查表: 缓存与视觉图配置边界核对
summary: >-
  深入多模态请求的视觉词元膨胀开销、EncoderCacheManager 在多轮变前缀对话与抢占驱逐重算中如何独立于文本 Prefix Caching 复用视觉编码特征（含 MRV2 下 Score 两级缓存接线边界）、ViT 预算打包与昇腾 EncoderAclGraphManager 图捕获回放，以及 msmodelslim / msprobe 在多模态新模型上线中的分工。
aliases:
  - EncoderAclGraphManager
  - EncoderCudaGraphManager
  - ViT Packing
  - ViT 分块图捕获
  - ViT 图捕获
  - 视觉特征缓存
  - 视觉编码缓存
  - 多模态特征缓存
  - 视觉词元缓存
  - mm_hash
  - msmodelslim
  - Service Profiling
  - MS Service Profiler
chapters:
  - '01'
  - '11'
  - '16'
order: 75
sources:
  - 'vllm@ced6857a:vllm/config/ec_manager_config.py#L12-L38'
  - 'vllm@ced6857a:vllm/v1/core/encoder_cache_manager.py#L58-L193'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L255-L260'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1490-L1500'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1672-L1785'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ec_manager/score_ec_manager.py#L32-L80'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ec_manager/score_ec_manager.py#L172-L299'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1107-L1279'
  - 'vllm@ced6857a:vllm/config/compilation.py#L550-L576'
  - 'vllm@ced6857a:vllm/v1/worker/encoder_cudagraph.py#L454-L548'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/encoder_acl_graph.py#L257-L368'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/configs/modelslim_config.py#L357-L428'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1164-L1189'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_runner.py#L279-L312'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/configuration/encoder_cache_manager.md#L1-L56'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/quantization.md#L13-L61'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/msprobe_guide.md#L234-L293'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/service_profiling_guide.md#L143-L240'
  - 'vllm@65ada0c4:vllm/v1/core/encoder_cache_manager.py#L96-L107'
  - 'vllm@65ada0c4:vllm/v1/core/encoder_cache_manager.py#L294-L326'
  - 'https://github.com/vllm-project/vllm/blob/c2cc003c5b644095cabcd5212d2967546ce344f8/vllm/distributed/ec_transfer/ec_events.py#L24-L39'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: multimodal-inference
    kind: builds-on
    note: 承接多模态前端 Patch 展开、M-RoPE 与四级缓存全景，深入调度器级 EncoderCacheManager 与视觉图执行机制
  - to: prefix-caching
    kind: alternative-to
    note: 文本前缀缓存按从头连续块哈希复用语言层 KV，而 EncoderCacheManager 按单张媒体哈希独立复用视觉编码向量
  - to: acl-graph
    kind: builds-on
    note: 复用昇腾 NPUGraph 与侧流 FIA 事件更新机制，承接视觉编码器按 token 预算桶分批捕获与回放
  - to: quantization
    kind: builds-on
    note: 多模态压缩使用 msmodelslim 产出按层前缀描述文件，在运行时对视觉塔与语言主干分别选配精度
  - to: msprobe-accuracy-debug
    kind: builds-on
    note: 多模态量化或开启视觉图后若出现看图答非所问，借助 PrecisionDebugger 与 AclGraphDumper 隔离视觉塔与融合点误差
contradicts: []
updated: '2026-12-02'
---

承接[多模态推理基础](multimodal-inference.md)的前端切块与占位展开，请求进入 vLLM V1 调度器（`Scheduler`）与 Worker（`ModelRunner`）后，**多模态视觉特征缓存（`EncoderCacheManager`）**按单张图像、视频或音频片段的内容哈希（`mm_hash`，由媒体内容与预处理参数算出的唯一指纹）独立管理编码器输出向量；一旦命中缓存，跨轮对话、分块预填充与显存抢占重算都可以复用对应编码器的结果。下文只看图像和视频采用视觉编码器（**ViT**，Vision Transformer）的路径。围绕这一机制需要厘清两道工程问题：为什么开启了文本前缀缓存（Prefix Caching）仍挡不住重复跑 ViT？当缓存未命中必须真跑 ViT 时，变长图像与视频又怎样装进静态昇腾图（`EncoderAclGraphManager`）加速？

```wiki-diagram
file: multimodal-encoder-cache-flow
```

## 图像与视频怎样膨胀成视觉词元，以及为什么 ViT 重算代价极不对等？

纯文本里一句话往往只有几十个 token；可一段多模态输入经过切片（`patch_size`，固定像素块边长）与空间/时间合并（`merge_size`，把相邻块聚合成语言输入槽）后，词元数量会急剧膨胀。拿一段 `8` 帧、分辨率 $896 \times 896$ 的短视频片段做示意推算（设时间合并为 `2`、`patch_size = 14`、空间合并 `2×2`）：

$$N_{\text{patch}} = \frac{8}{2} \times \frac{896}{14} \times \frac{896}{14} = 4 \times 64 \times 64 = 16{,}384, \qquad N_{\text{vis}} = \frac{16{,}384}{2 \times 2} = 4{,}096\text{ 槽}$$

别小看这 `4,096` 个输出嵌入槽（Embedding Slots）：进入空间合并层之前，视觉编码器要先在总计 **`16,384`** 个原始 Patch（图像块）上跑二三十层 Transformer。以 `Qwen2.5-VL` 类架构为例，即便窗口层只在局部小窗内交互，全注意力层仍要在 `4` 个各长 `4,096` 的时空网格序列上做双向全注意力（复杂度为 $4 \times 4{,}096^2$，随单帧网格长度 $s_f$ 呈二次方 $O(s_f^2)$ 增长；不分帧的全局 ViT 更达 $O(s^2)$）。相比之下，缓存在显存里的合并后特征向量仅随槽位数呈线性 $O(N_{\text{vis}})$ 增长（语言隐藏维为 `4096`、`BF16` 每数占 `2 B` 时，`4,096` 槽仅占 `32 MiB`）。注意 `EncoderCacheManager` 统计容量的单位正是这 `4,096` 个**纯多模态嵌入槽（`encoder embeddings`）**——夹在多张图片之间的换行符或文本分隔 token 不计入编码器缓存容量。

## `EncoderCacheManager` 如何独立于文本 Prefix Caching 复用特征？

很多读者会问：既然请求经 [API 入口的多模态预处理](api-server-entry.md#多模态输入pooling-与语音入口延伸导览) 组装进引擎后，已经开了语言模型的 [Prefix Caching（APC，自动前缀缓存）](prefix-caching.md)，多轮看图对话不就能直接复用历史 KV 块了吗？对照调度器 `_try_schedule_encoder_inputs()` 与 `_preempt_request()` 的真实调用链，会发现两者在三个高频生产场景下职责完全不同：

| 对比维度 / 场景 | 文本 KV Prefix Caching（`APC`） | 视觉特征缓存（`EncoderCacheManager`） |
|---|---|---|
| **缓存内容与寻址键** | 语言主干各层注意力 K/V 块；**必须从序列位置 `0` 起连续按块链式哈希** | ViT 投影后的 `[N_vis, D_llm]` 视觉嵌入；**按单张媒体独立 `mm_hash` 寻址，与前后文位置完全无关** |
| **场景 1：前序提示词变动的多轮 / RAG** | 第 2 轮在图片前改了系统提示词或插入新检索文档，从头连续前缀链当场断裂，图片及后文 KV 块 **100% 失配** | `check_and_update_cache()` 仍直接命中该图的 `mm_hash`，**完全省去 $O(s^2)$ ViT 重算**，仅需重跑语言层 Prefill |
| **场景 2：显存不足触发抢占重算** | `_preempt_request()` 释放被抢占请求的 KV 块并将 `num_computed_tokens` 归零；若未开 APC 或块被覆盖，恢复时须重算语言层 | `_preempt_request()` 对编码器仅调用 `free(request)` 将引用计数减 1 并移入 `freeable` 候选表，**未被新媒体挤出前物理特征仍留池内**，请求恢复时原地免重算取回 |
| **场景 3：[Chunked Prefill](chunked-prefill.md) 跨步切分** | 尚未算完的视觉区段还没有完整 KV 块 | ViT 采用双向注意力须整图一次算完，编码缓存通过引用计数跨多个调度步锁住该图特征，一旦已调度 token 越过该媒体占位区间（含投机草稿前瞻窗口）即在当步释放引用而不必等到整条请求完结（若设 `disable_chunked_mm_input` 则回退至整图边界前） |

反过来，如果某轮对话从第 `0` 个 token 到图片末尾与历史前缀一字不差、且 `APC` 已经命中了覆盖整张图片占位区间的 KV 块（即 `start_pos + num_encoder_tokens <= num_computed_tokens`），调度器扫未计算窗口时直接跨过该图，此时连 `EncoderCacheManager` 都无需读取，ViT 和语言层 Prefill 双双跳过。

### 上游单级引用计数 vs 昇腾 `ScoreEncoderCacheManager` 与 `main` 接线边界

在缓存淘汰策略上，上游默认 `EncoderCacheManager` 维护单级设备池：活跃请求持有 `cached[mm_hash]` 引用集合，一旦该请求已调度 token 越过媒体占位区间与投机草稿前瞻窗口（或在完成、被抢占时调用 `free`），零引用条目便提前进入 `freeable` 有序字典（不必等到整条请求结束）；当新图所需槽位超过剩余空槽（但小于可回收总槽位）时，按先进先出（**FIFO**）弹出最老条目追加进 `freed` 列表通知 Worker 释放物理显存。在多实例部署中，仅靠本地 `freed` 释放而不向集群网关同步淘汰信号，会让外部缓存感知路由器持续将热门底图误派给已驱逐副本并支付冷重跑 ViT 惩罚；社区上游在 `vllm@65ada0c4` 之后的提交（`c2cc003c`）将这一本地设备入池/驱逐/整池重置周期在 `encoder_cache_manager.py` 封装为 `ECStored`、`ECRemoved` 与 `AllECCleared` 事件，再由 `scheduler.py` 合并可选的连接器 `ECConnectorBase.take_events()`（基类默认返回空元组 `()`）经 ZMQ 统一外发（驱逐惩罚核算与 `--ec-events-config` 详见 [EPD 分离事件生命周期](epd-disaggregation.md#编码缓存事件生命周期ecstored--ecremoved--alleccleared与过期路由惩罚)）。

在 `vllm-ascend v0.30.0` 中，可将 `ec_manager_config` 的 `encoder_cache_manager_cls` 设为 `vllm_ascend.ec_manager.score_ec_manager.ScoreEncoderCacheManager`（若只传非空 `manager_config` 却漏设类名，会直接报 `manager_config requires encoder_cache_manager_cls to be set.`）。这会启用[多模态推理基础](multimodal-inference.md#单级-encodercachemanager-与昇腾-scoreencodercachemanager)拆解过的 **Pinned CPU（锁页主机内存，默认 `100,000` 槽）+ NPU 常驻池 + 设备临时槽** 三态评分架构：晋升判定用 CPU 候选得分 $\text{freq} \times \text{cal\_cost}(s)$（不含 `clock`）对比 NPU 可回收池（按 $(\text{freq} + \text{clock}) \times \text{cal\_cost}(s)$ 计分）的低 `promote_percentile=0.2` 条目分位门槛，淘汰时按槽位数留出 `watermark=0.2` 空槽余量，优先把高频且重算代价高的大图留驻芯片高带宽显存（**HBM**，默认 `max_clock=15`、`clock_decay_every=64`）。

> **版本工程边界提示（MRV2 接线现状）**：在 `v0.30.0` 中，上述锁页 CPU 与 NPU 之间的异步搬运由第一代执行器 `Model Runner V1`（`MRV1`）完整消费。而在全面切入新一代执行器 [Model Runner V2](model-runner-v2.md)（`MRV2`）的 `v0.34.0` 与 `main` 中，`MRV1` 已被移除；标准 MRV2 调度器仅通过 `get_freed_mm_hashes()` 走单级释放通路，并未接通 `ec_manager_metadata` 下发与 Worker 侧 Score CPU 晋升搬运消费（设备侧缺项时 `EncoderRunner` 会报 `Encoder cache miss for {mm_hash}.`）。因此在全量 MRV2 版本上，切勿假定 Score 两级 CPU-NPU 自动搬运已端到端闭环（各版精确演进见文末四版本切片）。

## ViT 预算打包与昇腾 `EncoderAclGraphManager` 图捕获回放

当新图片或新视频片段首次到达、编码缓存未命中时，请求必须真正跑一遍视觉编码器（注意把运行期特征缓存容量、下文视觉图分桶预算，与启动阶段 `profile_run` 按多模态最大单步假输入测算峰值激活分开，启动量测边界见 [KV 显存量测的多模态尺寸提示](kv-cache-memory-profiling.md#多模态输入的量测尺寸等于运行时限制吗)）。小分辨率多图并发时，ViT 同样会遭遇[主机侧算子下发瓶颈](ascend-runtime-and-tuning.md)；但由于不同图片分辨率各异、视频帧数不一，不能像纯文本 Decode 那样只按固定请求数录图。

上游 `EncoderCudaGraphManager` 与昇腾子类 **`EncoderAclGraphManager`** 采用**按输出视觉 token 预算分桶打包（ViT Packing）**的两层机制（通过 `--compilation-config '{"cudagraph_mm_encoder": true}'` 开启，默认关闭；`encoder_cudagraph_token_budgets`、`encoder_cudagraph_max_vision_items_per_batch` 与 `encoder_cudagraph_max_frames_per_batch` 留空时均可由模型协议预算自动推导）：

1. **执行期升序贪心装箱（`_execute_local`）**：收到一批待编码媒体项后，先按每项产出的视觉 token 数**升序排列**，在不超过每个编码路径（`path`）最大 `token_budget` 与每批最大视觉项数的前提下贪心拼成若干子批（如上图下半部示意：原序 `[M₀: 160, M₁: 192, M₂: 96]` 升序排成 `[96, 160, 192]` 后，先拼满 `桶 0: 96 + 160 = 256` 槽，再将 `M₁: 192` 放入 `256` 档位 `桶 1` 并余 `64` 槽；新版本还会比对拆开后的子桶预算之和以减少填充浪费，必要时提前封包）。每个子批挑选**能装下它的最小已捕获预算图**执行；单项超过最大预算档位时安全回退走单算子 **Eager**（逐算子动态下发）模式（但注意视频帧元数据缓冲上限 `encoder_cudagraph_max_frames_per_batch` 若被手工设得过小，引擎并不会自动裁剪视频帧数）；所有子批跑完后，再按原始媒体顺序散回（**Scatter**）还原 `[M₀, M₁, M₂]`，保证与语言序列的占位符严丝合缝对齐。
2. **昇腾 `EncoderAclGraphManager` 捕获与侧流 FIA 参数刷新**：
   - **捕获期（`_capture_budget_graph`）**：使用 `torch.npu.NPUGraph()`（昇腾静态计算图录制接口）与全局图内存池对各 `token_budget` 录制前向图，保存固定地址 `input_buffers` 与弱引用 `output_buffer`（结束时调用 `weak_ref_workspaces()` 释放多余引用）；
   - **回放期（`_run_budget_graph`）**：先把本子批像素与序列累积长度 `cu_seqlens` 填充拷入固定缓冲，随后触发 `graph_meta.graph.replay()`，并在独立侧流 `update_stream` 上调用 `update_encoder_graph_params()` 更新昇腾融合推理注意力算子（**FIA**）的真实序列边界。借助图内预埋的事件等待（Event Wait / Record，原理见 [ACL Graph 视觉图事件同步](acl-graph.md#在-ascend-上怎样保持本轮数据正确)），设备可按最新序列长度计算而不踩旧缓冲（高版本并补齐了侧流等待主拷贝完成与多维 `axis_keys` 支持，见文末切片）。

## 新多模态模型量化、精度对齐与服务级性能取证

把一套新多模态模型搬上昇腾生产环境时（支持矩阵与部署指南筛选见 [新模型上线标准流程](ascend-model-onboarding.md#2-多模态视觉vlm语音asr与嵌入embedding模型9-篇)），视觉塔与语言主干具有截然不同的数值分布与耗时特征，需串联三件昇腾原生工具闭环验证：

| 工具环节 | 配置与代码入口 | 在多模态上线与排障中的核心职责 |
|---|---|---|
| **离线压缩与分层加载（`msmodelslim`，昇腾离线量化工具）** | 离线用昇腾 ModelSlim 导出权重与 `quant_model_description.json`；在线传 `--quantization ascend` 激活 `AscendModelSlimConfig` | 按层名/前缀（`layer/prefix`）精细选配量化方法——通常对语言主干与 MoE 专家启用 `W8A8` 压缩，而对数值敏感的 ViT 视觉塔与跨模态投影层保留 `BF16/FP16` 浮点（直接加载原生 **FP8**［8 位浮点］权重均须带 `weight_block_size`；高版本硬件校验见文末切片） |
| **逐层/图模式精度排障（`msprobe`，昇腾精度比对工具）** | `--additional-config` 传内联 `dump_config`（自动落盘至 `.vllm_ascend/msprobe/msprobe_dump_config.json`，禁与旧 `dump_config_path` 同设） | 出现“看图答非所问”或量化掉点时，Eager 下用 `PrecisionDebugger`、开启视觉图/语言图时用带 `aclgraph_dump` 编译的 `AclGraphDumper`（详见 [msprobe 精度定位](msprobe-accuracy-debug.md)），用 `L0`（模块结构）或 `mix` 隔离分歧究竟出在 ViT 内部、`M-RoPE` 还是 `_merge_multimodal_embeddings` 融合后 |
| **服务级分段耗时剖析（Service Profiling）** | `--profiler-config` 配合 `/start_profile`、`/stop_profile` 接口（未配时返回 `404`），或启用 **MS Service Profiler**（`acl_task_time=0/1/2/3`，`2` 需预加载 `libmspti.so`［昇腾 PTI 性能追踪动态库］） | 把一次多模态请求的端到端首字时延（TTFT）拆清为前端媒体解码、ViT 编码、`EncoderCache` 主机到设备（H2D）搬运与语言层 Prefill 四段，并用 `L1` 级 AscendCL（昇腾底层运行时接口）拷贝轨迹确认瓶颈归属 |

## 缓存与视觉图配置边界核对

在生产环境调优视觉特征缓存、开启 ViT 预算图捕获或接入 ModelSlim / msprobe 时，以下五项约束最常触发启动报错或版本行为跳变：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
|---|---|---|
| **`ec_manager_config` 漏填类名** | 传入非空 `manager_config` 但 `encoder_cache_manager_cls` 为 `None` | `EncoderCacheManagerConfig.__post_init__` 抛 `ValueError: manager_config requires encoder_cache_manager_cls to be set.`；须显式填完整类路径 |
| **高版本 MRV2 启用 Score 两级缓存** | 在已移除 `MRV1` 的 `v0.34.0` / `main` 上配置 `ScoreEncoderCacheManager` | 标准 MRV2 调度器仅走 `get_freed_mm_hashes()`、未接通 `ec_manager_metadata` 下发与 CPU 搬运消费者，上游 `EncoderRunner` 抛 `RuntimeError: Encoder cache miss for {mm_hash}.`；升级前改回默认单级或 EPD 分离 |
| **视觉图传入非空多维捕获轴 `axis_keys`** | `v0.30.0` 下 `EncoderAclGraphManager` 收到非空 `axis_keys` | 抛 `NotImplementedError: Encoder ACL graphs with capture axes are not supported.`；需在 `v0.32.0rc+` 使用多维捕获轴 |
| **`msprobe` 新旧配置项混用** | `--additional-config` 同时设置 `dump_config` 与旧 `dump_config_path` | `AscendConfig` 启动校验直接报错 `Only one of additional_config.dump_config_path or additional_config.dump_config can be set.` |
| **无原生 FP8 硬件加载块缩放 FP8 权重** | 在缺少原生 FP8 矩阵乘的硬件上加载原生块缩放 FP8 权重 | `v0.30.0` 可解析块缩放走模型精度乘加，但 `v0.34.0` / `main` 由 `_require_fp8_weight_matmul()` 启动即硬拒绝；跨版升级须先检查卡型支持 |

## 对照源码

### 怎么开

- **编码器缓存与昇腾评分管理器**：上游默认启用单级 `EncoderCacheManager`（按嵌入槽位引用计数与 FIFO 回收，`encoder_cache_manager_cls=None`、`manager_config={}`）[C1]；在 `v0.30.0` 开启两级评分缓存需显式指定 `encoder_cache_manager_cls="vllm_ascend.ec_manager.score_ec_manager.ScoreEncoderCacheManager"`，可调 `cpu_cache_slots`（默认 `100000`）、`max_clock`（`15`）、`clock_decay_every`（`64`）、`watermark`（`0.2`）与 `promote_percentile`（`0.2`）[C6][S15]。调度器在 `_try_schedule_encoder_inputs()` 按未计算窗口与 `check_and_update_cache()` 跳过重复编码，抢占时在 `_preempt_request()` 调 `free(request)` 保留池内特征[C5]。
- **ViT 预算打包与 `EncoderAclGraphManager`**：传入 `--compilation-config '{"cudagraph_mm_encoder": true}'` 开启（预算列表、最大项数与最大帧数默认自动推导）[C9]；`_execute_local()` 升序贪心装箱并散回原序，昇腾 `EncoderAclGraphManager` 录制 `NPUGraph` 并在侧流调用 `update_encoder_graph_params()` 更新 FIA 序列参数[C11]。
- **量化、精度与服务级剖析**：离线使用 `msmodelslim` 导出权重与描述 JSON，在线传 `--quantization ascend` 由 `AscendModelSlimConfig` 按层前缀选配精度[S16]；精度排障传 `--additional-config '{"dump_config": ...}'` 分别驱动 Eager `PrecisionDebugger` 或图模式 `AclGraphDumper`[S17]；服务级分段剖析通过 `--profiler-config`（`/start_profile`、`/stop_profile`）或 MS Service Profiler `acl_task_time=0/1/2/3` 开启[S18]。

### 源码位置

- **编码器缓存配置、调度复用与三态搬运（`v0.30.0`，来源 1–8、15；`main` 与后续事件进展，来源 19–21）**：`EncoderCacheManagerConfig` 与单级 `EncoderCacheManager` 见来源 1–2；调度器实例化、抢占 `free(request)` 与未计算窗口 `_try_schedule_encoder_inputs` 见来源 3–5；昇腾 `ScoreEncoderCacheManager` 评分公式、`MRV1` 三态搬运及配置文档见来源 6–8、15；`main@65ada0c4` 本地淘汰与 `freeable` 管理见 `encoder_cache_manager.py`[C19][C20]，社区后续提交 `c2cc003c` 新增 `ECStored`/`ECRemoved`/`AllECCleared` 事件定义见 `ec_events.py`[S21]。
- **ViT 预算打包、视觉图管理与量化/排障工具链（`v0.30.0`，来源 9–14、16–18）**：上游 `cudagraph_mm_encoder` 配置与 `_execute_local` 升序装箱见来源 9–10；昇腾 `EncoderAclGraphManager` 见来源 11；`AscendModelSlimConfig`、`msprobe` 双模式转储器与 Service Profiling 指南见来源 12–14、16–18。文中 `8` 帧 $896\times 896$ 视频 `4,096` 槽与 `32 MiB` 账单按网格定义直接推算[A][D]；高版本 Score 两级缓存在 `MRV2` 下的端到端可用性待后续补齐搬运消费者后实机复核[I]。
