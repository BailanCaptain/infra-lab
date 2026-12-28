---
id: multimodal-inference
title: 多模态推理与视觉编码基础：Patch 展开、M-RoPE、ViT 数据并行与两级编码缓存
type: concept
origin: direct
legacyAnchors:
  常见误解: 多模态预处理与编码缓存核对
  生产边界与防坑速查表: 多模态预处理与编码缓存核对
summary: >-
  多模态推理先在前端完成媒体下载、CPU 预处理与占位展开，再经 ViT 编码原地覆写进文本嵌入并以三维 M-RoPE 注入时空坐标；本页讲清前端预处理、四级缓存分工、ViT --mm-encoder-tp-mode data 并行与 v0.30.0 两级 ScoreEncoderCacheManager。
aliases:
  - 多模态推理
  - 多模态预处理
  - 视觉编码
  - VL
  - VLM
  - Vision-Language Model
  - VLM 推理
  - multimodal inputs
  - image_grid_thw
  - 视觉 Patch 展开
  - M-RoPE
  - MRoPE
  - MRotaryEmbedding
  - AscendMRotaryEmbedding
  - mm-encoder-tp-mode
  - mm_encoder_tp_mode
  - mm_processor_cache_gb
  - mm_processor_cache_type
  - multi_modal_uuids
  - enable_mm_embeds
  - image_embeds
  - media_io_kwargs
  - VLLM_MEDIA_CACHE
  - run_dp_sharded_vision_model
  - EncoderCacheManager
  - ScoreEncoderCacheManager
  - 多模态编码缓存
chapters:
  - '01'
order: 70
sources:
  - 'https://arxiv.org/abs/2409.12191'
  - 'vllm@ced6857a:docs/design/mm_processing.md#L1-L78'
  - 'vllm@62d4bc3c:docs/features/multimodal_inputs.md#L469-L554'
  - 'vllm@ced6857a:vllm/model_executor/models/utils.py#L689-L725'
  - 'vllm@ced6857a:vllm/model_executor/models/vision.py#L146-L162'
  - 'vllm@ced6857a:vllm/model_executor/models/vision.py#L295-L326'
  - 'vllm@ced6857a:vllm/model_executor/layers/rotary_embedding/mrope.py#L15-L88'
  - 'vllm@ced6857a:vllm/v1/core/encoder_cache_manager.py#L19-L101'
  - 'vllm@62d4bc3c:vllm/config/multimodal.py#L324-L377'
  - 'vllm@ced6857a:vllm/multimodal/processing/processor.py#L1167-L1307'
  - 'vllm@ced6857a:vllm/multimodal/registry.py#L283-L369'
  - 'vllm@ced6857a:vllm/multimodal/media/connector.py#L204-L311'
  - 'vllm@ced6857a:vllm/multimodal/media/connector.py#L366-L465'
  - 'vllm@ced6857a:vllm/multimodal/parse.py#L673-L715'
  - 'vllm@ced6857a:vllm/multimodal/video_decoders/opencv.py#L125-L228'
  - 'vllm@ced6857a:vllm/multimodal/audio.py#L395-L517'
  - 'vllm@62d4bc3c:vllm/envs.py#L1006-L1029'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/rotary_embedding.py#L601-L684'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/triton/linearnorm/split_qkv_rmsnorm_mrope.py#L282-L335'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/_310p/ops/rotary_embedding.py#L90-L131'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ec_manager/score_ec_manager.py#L31-L150'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ec_manager/score_ec_manager.py#L157-L246'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ec_manager/score_ec_manager.py#L345-L439'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1142-L1278'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/triton/docs/rope.md#L1-L20'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: token
    kind: builds-on
    note: 多模态预处理器先按分辨率与合并步幅在 input_ids 里展开等量视觉占位 token，再与文本序列一起进模型
  - to: embedding
    kind: builds-on
    note: 视觉编码器输出的嵌入张量最终按占位掩码原地覆写进标准词向量表查出的 inputs_embeds
  - to: rope
    kind: builds-on
    note: M-RoPE 把一维位置索引扩展为 (T, H, W) 三维时空坐标并分段旋转头维度
  - to: epd-disaggregation
    kind: alternative-to
    note: 当多图或高分辨率视频把视觉编码器推成瓶颈时，可把单实例内置编码器切换为独立 E 节点池的 EPD 分离架构
contradicts: []
updated: '2026-12-02'
---

沿[请求全景](request-overview.md)与[分词入口](token.md)进入语言模型时，纯文本请求可以直接用编号查 [Embedding](embedding.md) 词表，过程见[模型探索 3D 沙盘](#/model)。图像或视频则先分成图像块（Patch），由视觉编码器（通常为 ViT，即 Vision Transformer）提取特征。音频走模型对应的采样和编码路径。下面以图像为例，看看视觉特征如何替换序列中的占位槽，再送入语言模型逐词生成。

```wiki-diagram
file: multimodal-plate-cutaway
```

## 一张图怎样变成语言模型吃得下的 token 序列？

前端处理器（MultiModal Processor，接入入口见 [API server 入口](api-server-entry.md)）收到一张图像后，并不等待 NPU 算完视觉网络才构造序列。它先在宿主机 CPU 上解码、整理成模型可读的像素张量，再按分辨率与合并步幅算出精确的视觉 token 数量；随后直接在 `input_ids` 里展开等量的**占位 token（placeholder token）**，同时附带像素块张量与三维网格描述符 `image_grid_thw = (T, H, W)`（时间网格数［静图为 `1`，视频为经时间步长合并后的网格数而非原始帧数］、竖向网格行数、横向网格列数）。

用最小位置示意看占位展开如何与语言序列对齐：设纯文本分为 $T_0, T_1$ 两个位置，图片 A 需要 `2` 个特征位置、图片 B 需要 `3` 个。按消息顺序展开后得到 `[T₀, A₀, A₁, T₁, B₀, B₁, B₂]` 共 `2 + 2 + 3 = 7` 个位置——A 占偏移 `1`、长度 `2`，B 占偏移 `4`、长度 `3`。

CPU 预处理器会先检测模型自身 processor 是否已展开占位标记；未展开则按更新规则补齐，并核验媒体数量、更新条目与占位范围一致。即便调用方直接传入文本编号也须维持这层映射；仅当某些模型 processor 要求文字与媒体联合输入时，框架才临时构造匹配文字，并非重套真实聊天模板。

以 `Qwen2.5-VL` 视觉切块规则做一次示意推算：设输入单张静图分辨率为 $448 \times 448$，视觉编码器块大小 `patch_size = 14`，经过视觉末尾的 $2 \times 2$ 空间合并（`spatial_merge_size = 2`，把相邻 4 块压成 1 个语言输入槽）后，送入语言主干的视觉 token 数为：

$$N_{\text{vis}} = T \times \frac{H_{\text{px}}}{\text{patch\_size} \times \text{merge}} \times \frac{W_{\text{px}}}{\text{patch\_size} \times \text{merge}} = 1 \times \frac{448}{28} \times \frac{448}{28} = 16 \times 16 = 256$$

若语言主干隐藏维 $D_{\text{llm}} = 4096$、`BF16`（每个浮点数占 `2 B`），这张图产出的视觉嵌入矩阵形状为 `[256, 4096]`，显存占 `2 MiB`。对照新一代 **`Qwen3-VL-8B`**（改用 `patch_size = 16`、`merge = 2`）：同一张 $448 \times 448$ 静图只产生 $(448/32)^2 = 14 \times 14 = \mathbf{196}$ 个视觉 token，送入语言入口的主特征 `[196, 4096]` 占约 `1.53 MiB`；但若计入给语言中间层喂入的 3 组 DeepStack 额外特征，单图拼在编码缓存里的完整张量 `[196, 16384]` 约占 `6.125 MiB`。进入执行器 `ModelRunner` 后，引擎先对未命中编码缓存的媒体调用 `embed_multimodal()` 跑完 ViT 与跨模态投影层，再由 `_merge_multimodal_embeddings` 按布尔掩码 `is_multimodal` 执行一次**原地覆写**：`inputs_embeds[is_multimodal] = mm_embeds_flat.to(dtype=inputs_embeds.dtype)`（除空输入短路或单行广播特例外，若产出的视觉向量行数与占位 token 数不一致，此处立即抛 `ValueError` 拦截）；进入语言主干后，这 `256`（或 `196`）个视觉位置都会像普通文本 token 一样各自占用 KV cache 块并参与自注意力计算，而非 1 张图只占 1 个 token。

```wiki-diagram
file: multimodal-fig-pipeline-mrope
```

### 预计算媒体向量、视频帧元数据与音频预处理边界

- **预计算媒体嵌入（`--enable-mm-embeds`）**：与文本 `--enable-prompt-embeds` 独立，允许绕过编码器直接传入 `image_embeds` 等特征张量，但仍须满足对应模型的布局契约。例如 Qwen2-VL 另需 `image_grid_thw`（在线单项 `3` 个整数），MiniCPM-V-2_6 另需 `image_sizes`（宽、高两个数），Qwen3-VL 还需中间层消费的 `deepstack` 额外视觉特征。在线 Chat 必须按**每张媒体一个内容项**提供向量，把多张图拼成一个内容项会导致占位数量与向量行数错位。
- **视频时间元数据与坏帧恢复**：客户端提前抽帧时应通过 `media_io_kwargs.video`（兼容 SDK 放 `extra_body`）保留 `fps`、`frames_indices`、`total_num_frames`、`duration`（及按需 `do_sample_frames`），否则模型无法区分相邻三帧与相隔十秒的三帧。OpenCV 解码路径提供默认关闭的 `video.frame_recovery`：遇坏帧失败时顺扫至下一目标帧之前寻找可读帧替代。注意该操作会改变观察内容，且只顺扫到最后一个目标帧，不保证补齐所有坏帧。
- **音频重采样、单声道与长音频静音切分**：音频输入需带采样率由解析器重采样；要求单声道的模型默认把多声道求平均（声道转换，非响度归一化）。支持切分的语音转写模型可走 `split_audio`，在每段上限末尾窗口内搜寻低能量切点（如 `max_clip_duration_s=30`、`overlap_duration_s=1`、`min_energy_window_size=1600`、`16000 Hz` 下，在 `480,000` 样本的末尾 `16,000` 样本中寻安静点；下一段从该切点接续，输出不重复保留 `1` 秒）。切分先转单声道再执行，且拒绝多维音频输入；它既非通用 Chat 音频步骤，也不同于语言模型的 [Chunked Prefill](chunked-prefill.md)。

## M-RoPE：怎样把二维空间与视频时间编进注意力旋转角？

把二维图像按行优先展平进一维序列后，原本在画面中上下紧挨的两个图像块，一维位置号会相差一整行宽度 $W$；视频帧之间也丢失了“同一像素随时间推进”的对齐关系。如果照搬纯文本的一维 [RoPE](rope.md)（旋转位置编码），语言主干只能硬学空间布局。

**M-RoPE（Multimodal Rotary Position Embedding，多模态三维旋转位置编码）**把每个 token 的位置索引从单个整数扩展为三维坐标矩阵 `positions`，形状为 `[3, num_tokens]`，三行依次记录时间 $T$、垂直行 $H$、水平列 $W$：

- **纯文本 token**：三行坐标完全相同（$T = H = W = p$），旋转结果严格退化为标准一维 RoPE，保证纯文本能力不受损；
- **图像与视频 Patch token**：三轴均在前序文本起始偏移 $p_{\text{base}}$ 之上顺延编码，$T$ 随视频时间网格递增（静图固定不变），$H = p_{\text{base}} + h_{\text{idx}}$ 与 $W = p_{\text{base}} + w_{\text{idx}}$（$h_{\text{idx}} \in [0, H_{\text{grid}}-1]$、$w_{\text{idx}} \in [0, W_{\text{grid}}-1]$）记录块在画面中的二维网格坐标；整张图结束后的下一个文本 token 从 $\max(T, H, W) + 1$ 继续顺延编号。

在每个注意力头内部，M-RoPE 按 `mrope_section`（例如 `head_dim = 128`、半维 `64` 时常见的 `[16, 24, 24]`，$16 + 24 + 24 = 64$）把旋转频率切为三段，分别用 $T$、$H$、$W$ 坐标查 `cos_sin_cache` 施加旋转。较新架构（如 Qwen3-VL / Qwen3.5）进一步采用**交错排布（`mrope_interleaved = True`）**，按模 3 余数把 $T/H/W$ 频段均摊到高中低频，避免单一空间轴独占全部高频分量。

在 `v0.30.0` 主基线中，`AscendMRotaryEmbedding` 按昇腾硬件与排布自动走四条执行通路（其中 **Triton** 是用于编写自定义融合核的领域语言编译器，**CANN** 是昇腾异构计算软件栈，**HBM** 是芯片上的高带宽显存）：

| 执行通路与算子入口 | 适用条件 | 关键工程行为 |
|---|---|---|
| **融合 Triton 算子 `triton_split_qkv_rmsnorm_mrope`** | `Qwen3-VL` / `Qwen3.5` 等启用补丁的注意力层 | 把 QKV 切分、QK **RMSNorm**（均方根归一化）与 M-RoPE 揉进单个核，减少中间结果写回 HBM |
| **独立 Triton 路径 `triton_mrope`** | `HAS_TRITON` 为真、二维 `positions` 且 `mrope_interleaved=True` | 当 `query.shape[0] > 65535` 时自动设置 `TRITON_ALL_BLOCKS_PARALLEL=1` 防调度器越界 |
| **原生 CANN 算子 `torch_npu.npu_mrope`** | 非交错排布且 `mrope_section == [16, 24, 24]` | 走 `rotary_mode="half"` 原生算子；遇到 1D `positions` 时自动传入 `[0, 0, 0]` 退化 |
| **`310P` 兼容路径 `AscendMRotaryEmbedding310`** | `Atlas 300I DUO (310P)` | 前向开始前由 `merge_mrope_cos_sin_for_apply` 预先合并静态 `cos/sin` 切片，避免核内三维寻址 |

## ViT 跨卡切分为什么常常不该走 TP？`--mm-encoder-tp-mode data`

当语言主干因为参数量大（如 32B / 72B）而开启[张量并行（TP=4 或 TP=8，将单层权重按列/行切分到多张卡协同计算）](tensor-parallel.md)时，默认的 `--mm-encoder-tp-mode weights` 会把同样套用 TP 的切法施到视觉编码器（ViT）上。这在多图并发场景下往往得不偿失：

1. **权重极小但通信极碎**：ViT 的隐藏维通常只有 `1152`–`1280`，全套权重仅数百 MB 到 `1 GiB` 左右，按卡切分省不下多少显存；可它同样有 `27`–`32` 层 Transformer，每层注意力与前馈网络结束都要做一次跨卡求和同步（**All-Reduce**，各卡把局部结果按位相加并各自拿到完整和），一次前向就会多出 `54`–`64` 次小载荷跨卡同步。
2. **头数整除陷阱**：某些视觉编码器的注意力头数不能被语言主干的 `tp_size` 整除（例如 `16` 个视觉头配 `TP=6`）。vLLM 的 `vision.py` 在模型调用检查并显式传入 `num_heads` 时，检测到 `num_heads % tp_size != 0` 会打印告警并回退到数据并行模式；但注意 `Qwen2.5-VL` / `Qwen3-VL` 的视觉塔并未传入 `num_heads`，因此**不会自动回退**，仍须在启动时显式指定 `--mm-encoder-tp-mode data`。

显式开启 **`--mm-encoder-tp-mode data`** 后，每张 TP 卡各自保留一份完整 ViT 权重，通用视觉模型由 `run_dp_sharded_vision_model` 按图分摊，而 `Qwen2.5-VL` / `Qwen3-VL` 等 M-RoPE 视觉塔走 `run_dp_sharded_mrope_vision_model` 按 Patch 总数均衡分摊到各卡独立编码。整个 ViT 内部 **0 次跨卡通信**，仅在编码器出口做**唯一一次 `tensor_model_parallel_all_gather`（全收集，每张卡交出自己算好的图片特征并拼齐发给各卡）**拼齐全部视觉嵌入并裁掉填充。代价仅每卡多占几百 MB ViT 权重显存，却能大幅压低多图请求的首字时延（**TTFT**，Time To First Token）；若还需将变长多图或视频装进静态图以减少主机下发开销，可进一步配合按视觉 token 预算分桶录图的 [ViT 预算打包与 EncoderAclGraphManager](multimodal-encoder-cache.md#vit-预算打包与昇腾-encoderaclgraphmanager-图捕获回放)。

## 重复图片怎样免重算：四级缓存分工与昇腾 `ScoreEncoderCacheManager`

多轮图文对话、文档检索增强生成（**RAG**，Retrieval-Augmented Generation）或高并发请求反复引用同一张底图时，一条多模态请求在进入语言生成前共经过四层独立缓存（各自占独立空间，清掉一层不会连带清掉其他层）：

```wiki-diagram
file: multimodal-fig-four-tier-cache
```

### 下载缓存、`mm_processor_cache`、编码缓存与 KV Cache 分工

下表梳理四级缓存的存放内容与边界（**LRU** 指最近最少使用淘汰，**SHM** 指进程间共享内存，**TTL** 指生存有效期，**APC** 指自动前缀缓存，**EPD** 指将编码器拆到独立节点池的编码-预填充-解码分离架构）：

| 缓存层级 | 保存什么 | 命中后省掉什么 | 关键边界与拓扑条件 |
|---|---|---|---|
| **HTTP 原始字节下载缓存**（`VLLM_MEDIA_CACHE`） | 远程 URL 下载的原始媒体字节（本地磁盘目录） | 省去再次 HTTP 下载；命中后仍须解码、预处理、编码与语言前向 | 按完整 URL 建键（非 UUID；`data:`/`file:` 不走此缓存）；默认 `5120 MiB` 淘汰目标（非硬磁盘上限，刚写文件受保护）、`24h` 滑动 TTL（读/写懒检查过期）；同 URL 内容变更须换地址 |
| **CPU 多模态预处理缓存**（`mm_processor_cache`） | CPU 预处理张量及其占位更新信息 | 省去相同媒体的重复 CPU 预处理；仍须经编码器或 EC 取得特征 | 默认 `4 GiB`（`0` 关闭）、类型 `lru`/`shm`（`shm` 单对象上限 `128 MiB`）；**仅当 `api_server_count == 1` 且（`DP=1` 或外部负载均衡器 external LB）时建立进程间缓存**（`lru` 接收端在 EngineCore，`shm` 在 Worker），否则退回 `processor_only` |
| **编码器缓存（EC）**（`EncoderCacheManager` / `ScoreEncoderCacheManager`） | 视觉/媒体编码器已算出的嵌入特征 | 省去对应媒体的重复 ViT 编码；语言层仍需继续处理 | 单实例由本节两类管理器维护（变前缀对话、抢占重算与分块预填充下的独立复用详见 [EncoderCacheManager 复用机制](multimodal-encoder-cache.md#encodercachemanager-如何独立于文本-prefix-caching-复用特征)）；跨实例复用与 EPD 见[编码器分离](pd-disaggregation.md#带图像的请求再把编码器分出去epd)与 [UCM 编码复用](ucm.md#多模态还有一份编码结果可以复用) |
| **[KV Cache](kv-cache.md) / [Prefix Caching（APC）](prefix-caching.md)** | 语言模型各层历史 K/V 状态 | 前缀完全一致时省去语言层 Prefill | 需前面各层产出相同的占位与哈希 |

以包含图片 A、B 的消息为例看部分命中合并：若 CPU `mm_processor_cache` 仅命中 A，预处理器只新算 B，随后必须把缓存 A 与新 B **按原消息顺序合回 `[A, B]`** 并重建占位区间（绝不能把新结果排在前面导致图文错配）。直通的预计算特征走独立分支，不受 CPU 媒体缓存推断。

### 媒体 UUID（`multi_modal_uuids`）与省传原图的边界

默认由框架按媒体内容与处理参数计算缓存身份；调用方也可通过 Chat 内容项的 `uuid`（Universally Unique Identifier，全局唯一标识符）或离线 `multi_modal_uuids` 指定稳定身份（不限格式，但同身份必须对应同内容与兼容处理方式，换图沿用旧 UUID 会复用错误内容）。

首次提交「实际内容 + UUID」建立缓存后，后续预期命中的请求才可只传 UUID、留空媒体内容。但**省略原图依赖实际缓存命中与对应解析器接受空项**：条目可能被淘汰、落到其他 API 进程或尚未就绪，缺内容又未命中会直接报错；多张图时 UUID 列表须与数据顺序、数量严格一致（某项留 `None` 按内容生成）。在 `v0.30.0` 主基线中，内容身份哈希按模态纳入 `media_io_kwargs`；双缓存（`mm_processor_cache` 与 APC）同时关闭时仍保留显式 UUID 供跨实例 EC 识别，且音频解析器亦允许空项配 UUID 走缓存命中。

### 单级 `EncoderCacheManager` 与昇腾 `ScoreEncoderCacheManager`

进入模型侧后，vLLM V1 原生 `EncoderCacheManager` 按**嵌入槽位数（encoder embeddings）**在 NPU 显存中维护单级缓存，引用归零且空间不足时按先进先出（**FIFO**，First-In First-Out）逐出。高并发线上服务里，单靠有限 NPU 显存做 FIFO 容易把高频复用的高分辨率大图顶出去。为此，`vllm-ascend v0.30.0` 引入面向热点复用的 **`ScoreEncoderCacheManager`** 两级编码器缓存体系：

```wiki-diagram
file: multimodal-fig-score-ec-cache
```

它的运转逻辑分成调度器决策与 Worker 执行两半：

1. **新算条目先落 CPU 大池**：未命中缓存而新经 ViT 算出的视觉嵌入，调度器先在主机内存池（`cpu_cache_slots` 默认 `100,000` 槽；若主机槽位不足则对零引用旧项按 `popitem(last=False)` 做 FIFO 逐出）登记。Worker 通过锁页内存（`pin_memory=True`，不换出到磁盘、可供 NPU 借 **DMA**［直接内存访问］异步执行设备到主机拷贝 **D2H**）与 `non_blocking=True` 拷入 `cpu_encoder_cache`，设备侧只暂存于 `tmp_encoder_cache`（待请求结束并移除请求状态、且不再有活跃请求引用该 `mm_hash` 时删除），不长期霸占 HBM，不会把所有算过的图片锁死在显存里引发显存溢出（**OOM**，Out of Memory）。
2. **基于重算代价与热度的评分晋升**：每次命中都会累计访问频次 `freq`（NPU 常驻项另带新鲜度 `clock`，每 `clock_decay_every = 64` 次请求衰减，上限 `max_clock = 15`），再乘以视觉重算代价与槽位之比 `cal_cost`（视觉自注意力为 $O(s^2)$、存储为 $O(s)$，比值随 Patch 长度 $s$ 线性增长，正比于 $\alpha s + \beta$）：

$$\text{score}_{\text{NPU}} = (\text{freq} + \text{clock}) \times \text{cal\_cost}, \qquad \text{score}_{\text{CPU 候选}} = \text{freq} \times \text{cal\_cost}, \qquad \text{cal\_cost}(s) = \frac{L_{\text{vis}}(\alpha s + \beta)}{4 \times 10^{14}}$$

其中 $L_{\text{vis}}$ 对 `qwen3_5` 取 `27` 层、其余默认 `32` 层。当 CPU 条目再次命中时，若 NPU 空槽足够则直接晋升；若空槽不足且可回收槽位足够，`should_promote` 把候选条目**不含 `clock`** 的得分 $\text{freq} \times \text{cal\_cost}$ 与 NPU 可回收集合 `npu_freeable` 中按**条目数**升序排在 **`promote_percentile`（默认 `0.2`，即低 `20%` 条目分位）** 的门槛比较。得分达到或超过门槛（`score >= threshold`）才批量淘汰低分项（按**槽位数**一次性清理到够放新项且尽量留出占总槽数 **`watermark`（默认 `0.2`）** 的空槽余量——注意 `promote_percentile` 按条目数计分位、`watermark` 按槽位数计空槽，两者刻度不同），再由 Worker 在当前 NPU 流发起非阻塞的主机到设备（**H2D**，Host-to-Device）拷贝晋升至常驻 `encoder_cache`，并由 `torch.npu.Event` 追踪拷贝完成与源缓冲生命周期。
3. **防御性兜底**：若调度器判定某条目在 CPU 缓存命中、但 Worker 临时缓存尚未就绪，`_get_encoder_output_from_cache` 会退回同步 H2D 补拷并写入 `tmp_encoder_cache`，避免状态微差演变成致命 cache miss。上述 CPU—NPU 三态搬运在 `v0.30.0` 由 `Model Runner V1` 完整消费；切入 `Model Runner V2` 后的消费者接线边界详见 [Score 两级缓存与 MRV2 接线边界](multimodal-encoder-cache.md#上游单级引用计数-vs-昇腾-scoreencodercachemanager-与-main-接线边界) 及文末四版本切片。

## 多模态预处理与编码缓存核对

部署多模态视觉语言模型（VLM）时，媒体下载缓存、UUID 省传、视觉占位覆写、ViT 跨卡切分与两级编码缓存的典型踩坑集中在以下六项：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
|---|---|---|
| **只传 UUID 省传原图却未命中** | 客户端省略原图仅交 `uuid`，但条目已被淘汰、落到其他 API 进程或尚未就绪；或 `multi_modal_uuids` 与数据长度不等 | 报 `Cache miss for ... but data is not provided.` 或参数校验拒绝；换图必须换新 UUID，省略原图前须做好未命中降级重传 |
| **`VLLM_MEDIA_CACHE` 磁盘目录与更新边界** | 目录无写权限引发 `OSError`、容量/TTL 设非法数字，或同一 URL 背后的图片内容已被覆盖更新 | `OSError` 告警并自动关闭下载缓存；非法数字在环境变量解析期报错；URL 内容更新必须换地址，不能依赖 `5120 MiB` 作硬磁盘封顶 |
| **视觉嵌入行数与占位槽不匹配** | 预计算 `--enable-mm-embeds` 把多张图拼进同一个内容项，或漏传 `image_grid_thw` / `image_sizes` / `deepstack` 布局字段 | 除空输入短路或单行广播外，`_merge_multimodal_embeddings` 立即抛出 `ValueError: Attempted to assign ... multimodal tokens to ... placeholders`；在线 Chat 严格保持每张媒体一个内容项 |
| **ViT 头数不能被语言主干 TP 整除** | 默认 `--mm-encoder-tp-mode weights` 下视觉注意力头数 `num_heads % tp_size != 0` | 仅显式传入 `num_heads` 的视觉塔会由 `vision.py` 自动回退到 `data` 模式（`Qwen2.5-VL` / `Qwen3-VL` 未传入该参数、不会自动回退）；多图并发推荐启动时直接显式传 `--mm-encoder-tp-mode data` |
| **M-RoPE 原生算子排布限制** | 非交错排布（`mrope_interleaved=False`）且 `mrope_section != [16, 24, 24]` | `AscendMRotaryEmbedding.forward_oot` 不报错，跳过 `torch_npu.npu_mrope` 并回退父类 Python/PyTorch 路径 |
| **`ScoreEncoderCacheConfig` 校验与高版本 MRV2 边界** | `cpu_cache_slots <= 0`、`clock_decay_every <= 0` 或 `watermark / promote_percentile` 越界 `[0, 1]`；或升级至全量 MRV2 的 `v0.34.0` / `main` | 配置非法立即抛 `ValueError`；`v0.34.0` 与 `main` 删除 `MRV1` 后 `MRV2` 尚未接通 Score 的 CPU-NPU 搬运消费者，升级须先切换单级缓存或 EPD 分离池 |

## 对照源码

### 怎么开

- **前端媒体入口、下载缓存与 CPU 预处理缓存**：Chat 使用 `image_url` / `video_url` / `audio_url` / `input_audio`（可附 `"uuid": "..."`），本地路径须由 `--allowed-local-media-path` 放行；离线使用 `multi_modal_data` 与 `multi_modal_uuids`。关键启动与环境配置：
  - `--enable-mm-embeds`（默认 `false`）：允许预计算媒体特征（如 `image_embeds` + 布局字段），不等于 `--enable-prompt-embeds`；
  - `--media-io-kwargs`（默认 `{}`，按模态传给加载器如 `video.frame_recovery`、帧率元数据）与 `--mm-processor-kwargs`（默认 `None`，传给模型 processor）；
  - `--mm-processor-cache-gb`（默认 `4` GiB，`0` 关闭）、`--mm-processor-cache-type`（默认 `lru`，可选 `shm`）、`--mm-shm-cache-max-object-size-mb`（默认 `128` MiB）；
  - HTTP 下载超时与磁盘缓存：`VLLM_IMAGE_FETCH_TIMEOUT=5`、`VLLM_VIDEO_FETCH_TIMEOUT=30`、`VLLM_AUDIO_FETCH_TIMEOUT=10`（均为初始尝试超时，重试递增）；`VLLM_MEDIA_CACHE`（默认空关闭）、`VLLM_MEDIA_CACHE_MAX_SIZE_MB`（默认 `5120`，按 MiB 计）、`VLLM_MEDIA_CACHE_TTL_HOURS`（默认 `24` 小时滑动有效期，`0` 非永久）。
- **ViT 改走数据并行**：在多图并发或视觉头数不能被 TP 整除的部署中，为 `vllm serve` 追加 `--mm-encoder-tp-mode data`（默认 `weights`）。
- **启用两级评分编码缓存 `ScoreEncoderCacheManager`**：通过 `ec_manager_config` 指定管理器类为 `vllm_ascend.ec_manager.score_ec_manager.ScoreEncoderCacheManager`，并按需调节 `cpu_cache_slots`（默认 `100000`）、`max_clock`（默认 `15`）、`clock_decay_every`（默认 `64`）、`watermark`（默认 `0.2`）与 `promote_percentile`（默认 `0.2`）。跨进程拆出独立 ViT 池时配合 `ECConnector` 走 [EPD 分离](epd-disaggregation.md)。

### 源码位置

以下编号与页首 `sources` 列表一一对应：

- **算法论文、官方设计文档与推导**：M-RoPE 原理见 Qwen2-VL 原论文（来源 1）[S1]；上游多模态处理架构与预计算嵌入指南见 `docs/design/mm_processing.md` 与 `docs/features/multimodal_inputs.md`（来源 2–3）[S2]；昇腾 Triton RoPE 说明见 `ops/triton/docs/rope.md`（来源 25）[S25]。文中 `448×448` 图像 `256` token / `2 MiB` 账单、`[T₀, A₀, A₁, T₁, B₀, B₁, B₂]` 占位对齐示意及 $\text{score} / \text{cal\_cost}$ 表达式均按定义直接推导 [D]。
- **上游多模态前端预处理、四级缓存、融合与 ViT 并行（`vllm@ced6857a`）**：`_merge_multimodal_embeddings` 原地覆写及越位抛错见 `models/utils.py`（来源 4）[C4]；ViT 头数回退与 `run_dp_sharded_vision_model` 见 `vision.py`（来源 5–6）[C6]；M-RoPE 与单级 `EncoderCacheManager` 见来源 7–8 [C8]；`MultiModalConfig` 默认值、CPU 预处理部分命中合并、进程间 `lru/shm` 拓扑判定及下载/音视频解析见来源 9–17 [C10][C12]。
- **昇腾 M-RoPE 与 `ScoreEncoderCacheManager` 实现（`vllm-ascend@c09d3e20`）**：`AscendMRotaryEmbedding` 四通路选路、`triton_split_qkv_rmsnorm_mrope` 与 `310P` 预合并见来源 18–20 [C18]；`ScoreEncoderCacheManager` 配置、评分淘汰/晋升、理论重算代价及 Worker 三态异步搬运见来源 21–24 [C21][C24]。
