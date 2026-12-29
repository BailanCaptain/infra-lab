---
id: multimodal-encoder-cache
title: 多模态视觉编码与特征缓存：ViT 分块图捕获与 EncoderCacheManager
type: feature
origin: direct
legacyAnchors:
  常见误解: 缓存与视觉图配置边界核对
  生产边界与防坑速查表: 缓存与视觉图配置边界核对
summary: >-
  同一张图换个问题，文本前缀变了，视觉特征还能复用吗？沿媒体键追踪引用、回收和设备取数，再用三张图算出 ViT 的回放预算，了解昇腾侧的图捕获、量化与精度排查。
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
  - 'vllm@62d4bc3c:vllm/config/ec_manager_config.py#L11-L29'
  - 'vllm@62d4bc3c:vllm/v1/core/encoder_cache_manager.py#L75-L326'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L286-L296'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1853-L1880'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L2064-L2225'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ec_manager/score_ec_manager.py#L35-L83'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ec_manager/score_ec_manager.py#L178-L315'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/mm/encoder_runner.py#L248-L289'
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L609-L655'
  - 'vllm@62d4bc3c:vllm/v1/worker/encoder_cudagraph.py#L591-L673'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/encoder_acl_graph.py#L317-L445'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/modelslim_config.py#L497-L568'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1314-L1339'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L341-L360'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/encoder_cache_manager.md#L1-L56'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/quantization.md#L13-L61'
  - 'vllm-ascend@4fdaeb39:docs/source/developer_guide/performance_and_debug/msprobe_guide.md#L234-L293'
  - 'vllm-ascend@4fdaeb39:docs/source/developer_guide/performance_and_debug/service_profiling_guide.md#L143-L240'
  - 'vllm@65ada0c4:vllm/v1/core/encoder_cache_manager.py#L96-L107'
  - 'vllm@65ada0c4:vllm/v1/core/encoder_cache_manager.py#L294-L326'
  - 'vllm@65ada0c4:vllm/v1/core/encoder_cache_manager.py#L196-L209'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1788-L1800'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1271-L1275'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ec_manager/score_ec_manager.py#L368-L480'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_model_state.py#L20-L46'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L24-L179'
verified: [releases/v0.34.0, main]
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
    note: 复用昇腾 NPUGraph 与侧流 FIA 事件更新机制，承接视觉编码器按预算捕获、按整批选图回放
  - to: quantization
    kind: builds-on
    note: 多模态压缩使用 msmodelslim 产出按层前缀描述文件，在运行时对视觉塔与语言主干分别选配精度
  - to: msprobe-accuracy-debug
    kind: builds-on
    note: 多模态量化或开启视觉图后若出现看图答非所问，借助 PrecisionDebugger 与 AclGraphDumper 隔离视觉塔与融合点误差
contradicts: []
updated: "2026-12-28"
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

默认的 `EncoderCacheManager` 只管一个设备池。两条请求都引用图片 X，第一条用完时，X 仍要留给第二条。等最后一条请求也用完 X，管理器才把它移进 `freeable`。此时向量仍在设备上，新请求还能直接复用。

什么时候才真正腾出位置？新图放不下、但可回收的槽位足够时，管理器按先进先出（**FIFO**）从 `freeable` 取出最早可回收的条目，把媒体键记进 `freed`。同一轮调度中，X 如果刚被淘汰又被重新分配，发送前会从释放名单中过滤掉。Worker 只删除最终名单中的向量。多实例部署还要区分本地回收和[跨实例路由](epd-disaggregation.md)，单看本地名单无法判断网关把下一条请求发给了谁。

同一请求里放了两次图片 X，会怎样？昇腾 `ScoreEncoderCacheManager` 用 `request_hash_refs` 记录每条请求对同一哈希的引用次数。第一处用完时，第二处仍需访问 X。管理器还会比较访问频次和重算代价，按条目分位与空槽水位决定晋升和淘汰，具体算例见[两级评分策略](multimodal-inference.md#单级-encodercachemanager-与昇腾-scoreencodercachemanager)。

**调度器记为命中，Worker 能取到向量吗？** 默认单级路径通过 `get_freed_mm_hashes()` 通知 Worker 释放条目。评分管理器另有晋升元数据，标准 [Model Runner V2](model-runner-v2.md) 没有接收它并从主机搬回特征的步骤。`EncoderRunner` 读取当前区间所需的向量时若发现缺项，会报 `Encoder cache miss for {mm_hash}.`；仅供草稿前瞻的位置可先用词嵌入。

## ViT 预算打包与昇腾 `EncoderAclGraphManager` 图捕获回放

当新图片或新视频片段首次到达、编码缓存未命中时，请求必须真正跑一遍视觉编码器（注意把运行期特征缓存容量、下文视觉图分桶预算，与启动阶段 `profile_run` 按多模态最大单步假输入测算峰值激活分开，启动量测边界见 [KV 显存量测的多模态尺寸提示](kv-cache-memory-profiling.md#多模态输入的量测尺寸等于运行时限制吗)）。小分辨率多图并发时，ViT 同样会遭遇[主机侧算子下发瓶颈](ascend-runtime-and-tuning.md)；但由于不同图片分辨率各异、视频帧数不一，不能像纯文本 Decode 那样只按固定请求数录图。

上游 `EncoderCudaGraphManager` 与昇腾子类 **`EncoderAclGraphManager`** 采用**按输出视觉 token 预算分桶打包（ViT Packing）**的两层机制（通过 `--compilation-config '{"cudagraph_mm_encoder": true}'` 开启，默认关闭；`encoder_cudagraph_token_budgets`、`encoder_cudagraph_max_vision_items_per_batch` 与 `encoder_cudagraph_max_frames_per_batch` 留空时均可由模型协议预算自动推导）：

1. **按整批选择预算**。假设同一条视觉路径上有三张图，原序为 `[M₀:160, M₁:192, M₂:96]`。`_execute_local` 按输出长度降序排列为 `[192, 160, 96]`，总共 `448` 槽。若已捕获 `256` 和 `512` 两档，且一次能接收三项，就选 `512`，余 `64` 槽。若最大档只有 `256` 或项数超限，该路径整批走 Eager。每条路径最多回放一次，最后按原序把向量放回各自的占位区间。视频帧缓冲上限也要与输入相符，预算不足不会自动裁剪视频。
2. **昇腾 `EncoderAclGraphManager` 捕获与侧流 FIA 参数刷新**：
   - **捕获期（`_capture_budget_graph`）**：使用 `torch.npu.NPUGraph()`（昇腾静态计算图录制接口）与全局图内存池按路径录图。有额外捕获轴时，图键为 `(token_budget, axis_keys)`，否则只用 `token_budget`，保存固定地址 `input_buffers` 与弱引用 `output_buffer`（结束时调用 `weak_ref_workspaces()` 释放多余引用）；
   - **回放期（`_run_budget_graph`）**：先把本批像素与序列累积长度 `cu_seqlens` 填充拷入固定缓冲，随后触发 `graph_meta.graph.replay()`，并在独立侧流 `update_stream` 上调用 `update_encoder_graph_params()` 更新昇腾融合推理注意力算子（**FIA**）的真实序列边界。借助图内预埋的事件等待（Event Wait / Record，原理见 [ACL Graph 视觉图事件同步](acl-graph.md#在-ascend-上怎样保持本轮数据正确)），设备可按最新序列长度计算而不踩旧缓冲。`update_stream.wait_stream` 先让侧流等主流拷贝完成，再刷新真实边界。

## 新多模态模型量化、精度对齐与服务级性能取证

把一套新多模态模型搬上昇腾生产环境时（支持矩阵与部署指南筛选见 [新模型上线标准流程](ascend-model-onboarding.md#2-多模态视觉vlm语音asr与嵌入embedding模型11-篇)），视觉塔与语言主干具有截然不同的数值分布与耗时特征，需串联三件昇腾原生工具闭环验证：

| 工具环节 | 配置与代码入口 | 在多模态上线与排障中的核心职责 |
|---|---|---|
| **离线压缩与分层加载（`msmodelslim`，昇腾离线量化工具）** | 离线用昇腾 ModelSlim 导出权重与 `quant_model_description.json`；在线传 `--quantization ascend` 激活 `AscendModelSlimConfig` | 按层名/前缀（`layer/prefix`）精细选配量化方法——通常对语言主干与 MoE 专家启用 `W8A8` 压缩，而对数值敏感的 ViT 视觉塔与跨模态投影层保留 `BF16/FP16` 浮点（直接加载原生 **FP8**［8 位浮点］权重均须带 `weight_block_size`；还需支持原生 FP8 矩阵乘） |
| **逐层/图模式精度排障（`msprobe`，昇腾精度比对工具）** | `--additional-config` 传内联 `dump_config`（自动落盘至 `.vllm_ascend/msprobe/msprobe_dump_config.json`，禁与旧 `dump_config_path` 同设） | 出现“看图答非所问”或量化掉点时，Eager 下用 `PrecisionDebugger`、开启视觉图/语言图时用带 `aclgraph_dump` 编译的 `AclGraphDumper`（详见 [msprobe 精度定位](msprobe-accuracy-debug.md)），用 `L0`（模块结构）或 `mix` 隔离分歧究竟出在 ViT 内部、`M-RoPE` 还是 `_merge_multimodal_embeddings` 融合后 |
| **服务级分段耗时剖析（Service Profiling）** | `--profiler-config` 配合 `/start_profile`、`/stop_profile` 接口（未配时返回 `404`），或启用 **MS Service Profiler**（`acl_task_time=0/1/2/3`，`2` 需预加载 `libmspti.so`［昇腾 PTI 性能追踪动态库］） | 把一次多模态请求的端到端首字时延（TTFT）拆清为前端媒体解码、ViT 编码、`EncoderCache` 主机到设备（H2D）搬运与语言层 Prefill 四段，并用 `L1` 级 AscendCL（昇腾底层运行时接口）拷贝轨迹确认瓶颈归属 |

## 缓存与视觉图配置边界核对

在生产环境调优视觉特征缓存、开启 ViT 预算图捕获或接入 ModelSlim / msprobe 时，以下五项约束最常触发启动报错或版本行为跳变：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
|---|---|---|
| **`ec_manager_config` 漏填类名** | 传入非空 `manager_config` 但 `encoder_cache_manager_cls` 为 `None` | `EncoderCacheManagerConfig.__post_init__` 抛 `ValueError: manager_config requires encoder_cache_manager_cls to be set.`；须显式填完整类路径 |
| **调度命中而设备缺项** | 只配置了 `ScoreEncoderCacheManager`，没有实际搬运机制 | 当前区间查不到特征会报 `Encoder cache miss`。单实例用默认单级缓存，分离部署另核对 EPD 连接器 |
| **多维捕获轴** | 预算相同，模型给出的 `axis_keys` 不同 | 每条路径按 `(token_budget, axis_keys)` 找图，仅按预算核对会漏掉额外图实例 |
| **`msprobe` 新旧配置项混用** | `--additional-config` 同时设置 `dump_config` 与旧 `dump_config_path` | `AscendConfig` 启动校验直接报错 `Only one of additional_config.dump_config_path or additional_config.dump_config can be set.` |
| **原生块缩放 FP8 权重** | 硬件缺少原生 FP8 矩阵乘能力 | `_require_fp8_weight_matmul()` 拒绝加载。先检查卡型和权重分块配置 |

## 对照源码

### 怎么开

- **编码缓存**。`encoder_cache_manager_cls=None`、`manager_config={}` 使用单级管理器。调度器在 `_try_schedule_encoder_inputs` 中检查复用，在 `_preempt_request` 中释放请求引用。[C1][C4][C5] 评分管理器可记录主机预算和晋升计划，配置说明中的搬运流程需另核对实际执行器。[C6][S15][C8]
- **ViT 预算打包与 `EncoderAclGraphManager`**：传入 `--compilation-config '{"cudagraph_mm_encoder": true}'` 开启（预算列表、最大项数与最大帧数默认自动推导）[C9]；`_execute_local()` 降序排列并为每条路径选整批预算，昇腾 `EncoderAclGraphManager` 录制 `NPUGraph` 并在侧流调用 `update_encoder_graph_params()` 更新 FIA 序列参数[C11]。
- **量化、精度与服务级剖析**：离线使用 `msmodelslim` 导出权重与描述 JSON，在线传 `--quantization ascend` 由 `AscendModelSlimConfig` 按层前缀选配精度[S16]；精度排障传 `--additional-config '{"dump_config": ...}'` 分别驱动 Eager `PrecisionDebugger` 或图模式 `AclGraphDumper`[S17]；服务级分段剖析通过 `--profiler-config`（`/start_profile`、`/stop_profile`）或 MS Service Profiler `acl_task_time=0/1/2/3` 开启[S18]。

### 源码位置

- **缓存与设备取数**。默认管理器维护 `freeable`，调度器将已淘汰的哈希交给 Worker。[C2][C22][C23] 评分管理器单独生成元数据，并按请求统计重复哈希。[C24] `main` 的重置、释放名单过滤与 FIFO 淘汰见 [C19][C20][C21]。
- **ViT 预算打包、视觉图管理与量化/排障工具链（`v0.34.0`，来源 9–14、16–18）**：上游 `cudagraph_mm_encoder` 配置与 `_execute_local` 降序排列、逐路径选择整批预算见 [C9][C10]；昇腾 `EncoderAclGraphManager` 见来源 11；`AscendModelSlimConfig`、`msprobe` 双模式转储器与 Service Profiling 指南见来源 12–14、16–18。文中 `8` 帧 $896\times 896$ 视频 `4,096` 槽与 `32 MiB` 账单按网格定义直接推算[A][D]；`patch_model_state.py` 将视觉图管理器换成昇腾实现 [C25]，FP8 能力检查见 [C26]。
