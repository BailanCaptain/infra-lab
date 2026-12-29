---
id: pooling-and-non-ar
title: 生成、池化与语音转写分别走哪条计算路径
type: concept
origin: direct
legacyAnchors:
  常见误解: 池化评分与语音服务边界核对
  生产边界与防坑速查表: 池化评分与语音服务边界核对
summary: >-
  同样是处理一段输入，有的任务要接着写，有的只要一个向量或分数。看输出怎样产生，就能判断模型是否需要一轮轮解码。
aliases:
  - Pooling
  - pooling runner
  - --runner pooling
  - 非自回归推理
  - Embedding 模型推理
  - Reranker
  - Reward 模型
  - 生成式评分
  - generative_scoring
  - /generative_scoring
  - /v1/embeddings
  - /v1/score
  - /v1/rerank
  - /v1/audio/transcriptions
  - /v1/realtime
  - Pooler
  - CLSPool
  - LastPool
  - MeanPool
  - Encoder-Decoder
  - Whisper ASR
  - is_encoder_decoder
  - AttentionType.ENCODER_DECODER
  - BERT
  - BGE
chapters:
  - '05'
order: 85
sources:
  - 'https://arxiv.org/abs/1810.04805'
  - 'https://arxiv.org/abs/2212.04356'
  - 'vllm@62d4bc3c:docs/serving/online_serving/generative_scoring.md#L1-L64'
  - 'vllm@62d4bc3c:docs/models/pooling_models/scoring.md#L1-L32'
  - 'vllm@62d4bc3c:docs/serving/online_serving/speech_to_text.md#L1-L189'
  - 'vllm@62d4bc3c:vllm/config/pooler.py#L15-L64'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/pooler/seqwise/methods.py#L21-L119'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/pooler/activations.py#L79-L125'
  - 'vllm@62d4bc3c:vllm/config/model.py#L737-L755'
  - 'vllm@62d4bc3c:vllm/entrypoints/generate/generative_scoring/serving.py#L47-L102'
  - 'vllm@62d4bc3c:vllm/entrypoints/generate/generative_scoring/serving.py#L194-L450'
  - 'vllm@62d4bc3c:vllm/entrypoints/generate/generative_scoring/api_router.py#L26-L61'
  - 'vllm@62d4bc3c:vllm/entrypoints/pooling/factories.py#L126-L233'
  - 'vllm@62d4bc3c:vllm/entrypoints/speech_to_text/base/serving.py#L97-L154'
  - 'vllm@62d4bc3c:vllm/entrypoints/speech_to_text/base/serving.py#L268-L321'
  - 'vllm@62d4bc3c:vllm/entrypoints/speech_to_text/realtime/connection.py#L98-L163'
  - 'vllm@62d4bc3c:vllm/envs.py#L1056-L1073'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_mask.py#L57-L70'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/_310p/attention/attention_mask.py#L139-L168'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L1223-L1246'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L1289-L1296'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L1450-L1458'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L440-L450'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1601-L1617'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L2418-L2451'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L960-L979'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: prefill
    kind: builds-on
    note: Pooling 模型只做一次等价于 Prefill 的全序列逻辑前向（支持分块的池化头可跨调度步完成），没有后续逐词 Decode 循环
  - to: attention-qkv
    kind: builds-on
    note: 双向编码器（非因果）与因果池化、交叉注意力的掩码差异建立在 Q/K/V 注意力基础上
  - to: sampling
    kind: alternative-to
    note: Pooling 路径完全绕过 lm_head 词表投影与 Sampler 采词，直接把末层隐藏状态送入 Pooler
  - to: acl-graph
    kind: conflicts-with
    note: Encoder-Decoder 模型受限于交叉注意力与动态编码长度，与全图捕获冲突并自动降级为 PIECEWISE 或 Eager
contradicts: []
updated: "2026-12-28"
---

把三种请求放在一起看。

- 发来一句提问，希望得到一段回答。模型读完问题，选出第一个词，再把它送回模型继续生成，这叫[自回归生成](prefill.md)。
- 发来一段文字，希望存进检索库。模型把各位置的表示汇成一个向量，叫**池化**（Pooling）。文本向量化（Embedding）、检索重排（Reranker）和奖励打分（Reward）都能走 `--runner pooling` 路径，直接输出向量或分数，无需循环选词。
- 发来一段录音，希望得到文字。语音识别模型 Whisper 先用编码器提取声音特征，解码器再参照这些特征逐词生成转写。它仍然需要自回归解码。

完整的文字生成过程见[请求全景](request-overview.md)，也可在[模型探索 3D 沙盘](#/model)回看各层的分工。

## 三条执行主线对比：Generate、Pooling 与 Encoder-Decoder

```wiki-diagram
file: pooling-fig-ar-vs-pooling
```

把三类模型在单次请求里的核心执行与资源特征放到同一张表里对照：

| 对比维度 | 自回归生成（`--runner generate`） | 池化模型（`--runner pooling`） | 编解码器（`is_encoder_decoder`，如 Whisper） |
|---|---|---|---|
| **典型任务与模型** | 对话、代码、推理（`Qwen3-8B` / `Qwen3-30B-A3B`） | Embedding（BGE / Qwen3-Embedding）、Reranker、Reward | 语音识别 ASR（Whisper）、神经机器翻译 |
| **前向阶段形态** | `1` 次逻辑 Prefill（可分块，直接产出首词）+ $(T_{\text{out}} - 1)$ 步 Decode | **仅 `1` 次逻辑前向**（支持分块的如 `LastPool` 可跨调度步完成），无 Decode 循环 | `1` 次 Encoder 前向 + $T_{\text{out}}$ 步 Decoder |
| **注意力因果性** | 严格因果（上三角屏蔽未来位置） | 双向编码器（BERT/BGE）**非因果**；Decoder 底座（Qwen3-Emb）保持**因果** | Encoder 双向非因果；Decoder 自注意力因果 + 交叉注意力全看 Encoder |
| **KV Cache 行为** | 持续写入并跨步复用历史 K/V | 双向纯编码器不写跨步 KV；因果池化不进入 Decode 复用 | Decoder 额外在 `AttentionType.ENCODER_DECODER` 槽位常驻整段 Encoder K/V |
| **出口模块** | `lm_head` → `Sampler` | 在执行器中跳过 `compute_logits`，直入 `self._pool()` | Decoder 末层 → `lm_head` → `Sampler` |
| **昇腾图模式支持** | 支持 `FULL_DECODE_ONLY` / `PIECEWISE` | 以大吞吐变长整段（或分块）前向为主，不依赖 Decode 全图 | `platform.py` 强制将非 `PIECEWISE`/`NONE` 模式降级回 `PIECEWISE`（或 `NONE`） |

因为池化路径没有逐字回读历史 KV 的 Decode 循环，一次全序列逻辑前向的算术强度高，属于典型的**计算受限（Compute-bound）**负载，调优重点是拉大并发批总 token 数而非压低单步 Decode 时延。

## `--runner pooling` 核心机制：掩码硬件分岔与池化头

昇腾运行器在 `pool()` 中把隐藏向量交给上游池化头，拿到向量或分数就能结束，不再进入逐词采样。

启动池化服务时，传入 `--runner pooling`（或 `--runner auto` 自动识别模型架构）即可让引擎切入池化模式。在默认 `--convert auto` 下，支持自动转换的生成架构会尝试转换为 `embed` 池化任务运行；只有当架构无可用池化转换路径（或显式关闭自动转换）时，`ModelConfig` 初始化阶段才会直接报错拦下。

进入前向计算后，池化模型在昇腾上最关键的两个机制是**注意力掩码分岔**与**池化头归约**：

```wiki-diagram
file: pooling-fig-mask-and-heads
```

### 1. 双向编码器为什么在 A2/A3/950DT 必须传 `mask = None`，却在 310P 必须造掩码？

对于 BERT、RoBERTa、BGE 等**双向编码器**（`causal = False`），序列中每个 token 都必须能看见前后所有其他 token。如果在昇腾上不小心把默认因果掩码送进注意力算子，模型就会退化成只能看左边的残缺表示（尤其第 0 个 `[CLS]` 位置只能看见它自己、完全看不见后面的句子正文，导致不同输入算出的向量几乎一模一样），输出向量相似度全面崩塌。

`vllm-ascend` 的 `attention_mask.py` 与 `attention_v1.py` 为此做了细腻的硬件分流：

- **Atlas A2 / A3 / 950DT（标准后端）**：当 `causal == False` 时，`get_attention_mask` **显式返回 `None`**。原因是主力融合算子 [FIA（融合推理注意力）](ascend-flash-attention.md) 会把任何传入的掩码按 `defaultMask (sparse_mode=0)` 执行，导致上三角被错误遮蔽；随后在 `AscendAttentionBackendImpl.forward` 中，池化请求只要是非因果注意力或该层为 `ENCODER_ONLY`，便绕开 `FIA`，转调 `_forward_encoder_attention`，以紧凑变长排布 `input_layout="TND"`（`Token × Head × Dim`）直接调用 `torch_npu.npu_fusion_attention`（不传因果掩码，且在 `query.shape[0] > actual_seq_qlen[-1]` 时给尾部补 `0` 吸收对齐填充）。
- **Atlas A2 / A3 / 950DT（因果池化模型）**：对于基于 Decoder 架构微调出来的 Embedding / Reranker / Reward 模型（例如 Qwen3-Embedding，`causal = True`），`get_attention_mask` 返回 `2048×2048` 布尔因果掩码，照常走标准因果注意力通路，只看左文。
- **Atlas 300I DUO (`310P` 兼容后端)**：`310P` 底层注意力算子不接受 `mask = None`。因此在 `_310p/attention/attention_mask.py` 中覆写了同一接口：遇到 `runner_type == "pooling"` 且 `causal == False` 时，专门构造一张全零非屏蔽加性掩码，并用 `torch_npu.npu_format_cast(..., ACL_FORMAT_FRACTAL_NZ)` 转成[分形排布（FRACTAL_NZ，昇腾达芬奇架构专用的二维分块内存格式）](tensor-layout.md)后缓存复用。

### 2. 三类序列池化头与分块限制

跳过 `lm_head` 与采样器之后，形状为 `[N_total, H]` 的紧凑隐藏状态张量进入 `Pooler`（`PoolerConfig` 同时支持序列级 `CLS / LAST / MEAN` 与逐 token 级 `ALL / STEP`，以及末端激活函数 `PoolerNormalize`、`PoolerClassify`、`PoolerMultiLabelClassify`、`PoolerIdentity`）：

- **`CLSPool`（首词提取）**：直接切片取出每条请求第 0 个位置（`[CLS]`）的向量 `hidden_states[first_token_indices_gpu]`。常见于 BERT / BGE 系列。
- **`LastPool`（末词提取）**：切片取出每条请求最后一个有效 token 的向量 `hidden_states[last_token_indices_gpu]`。因为因果注意力下只有最后一个位置汇聚了整句上下文，几乎所有 Decoder 底座的 Embedding 与 Reward 模型都选 `LAST`。
- **`MeanPool`（全句均值）**：将同属一条请求的所有 token 向量转成 `FP32` 累加后再除以该句长度 $L_i$，并在启用末端激活（`PoolerConfig.use_activation=True`，默认开启）时再做一次 **L2 单位长度归一化**（把向量除以其欧氏范数，便于下游直接用点积算余弦相似度）：

$$h_{\text{pool}}^{(i)} = \frac{1}{L_i} \sum_{t=1}^{L_i} h_{i,t}, \qquad \hat{h}^{(i)} = \frac{h_{\text{pool}}^{(i)}}{\|h_{\text{pool}}^{(i)}\|_2}$$

为了避免大 batch、长文本下一次性转 `FP32` 撑爆显存，vLLM 的 `MeanPool` 按固定 `16 MiB` 块大小（`_MEAN_POOL_ACCUMULATION_CHUNK_BYTES`）分段调用 `segment_sums.index_add_` 累加。例如隐维 $H = 4096$、`FP32` 每 token 占 `16 KiB`，每块正好处理 $16\text{ MiB} / 16\text{ KiB} = 1024$ 个 token。

**一条极易踩坑的分块约束**：`CLSPool.forward` 与 `MeanPool.forward` 入口都会检查 `pooling_cursor.is_partial_prefill()`——一旦请求被 [Chunked Prefill（分块预填充）](chunked-prefill.md)拆成半截执行，两者都会立即抛出 `RuntimeError`！原因很直观：如果只算了前半段或后半段，要么拿不到完整均值、要么首词已被切在上一批。只有 `LastPool` 能在完整因果 KV 支撑下与分块前向协同；调度器也会专门保护非分块池化请求不被拆半。

在 HTTP 入口侧，Embedding、分类、打分、重排与通用池化分别挂载 `/v1/embeddings`、`/classify`、`/score`、`/rerank` 与 `/pooling`，由模型支持的任务与所选 pooling 任务决定准入——只改 URL 不会给生成模型补出向量或分类头。`/rerank` 把 `query` 与候选 `documents` 逐对比较并返回原候选 `index`（不可把返回顺位当输入序号）。此外，池化模型可通过[输入输出插件](platform-plugin-registration.md#输入输出插件为什么能把一张图拆成多个请求)把一份自定义应用输入拆成多个模型子请求再合并结果，不能直接用 HTTP 请求数代替模型计算任务数。

## 生成式评分（`/generative_scoring`）：与 Pooling `/score` 的边界及概率比较

如果没有专门的池化重排模型，也可以用生成模型的下一词概率分布做打分——vLLM 为此提供独立的 **`POST /generative_scoring`** 入口。它与池化 `/score`（分类头、双编码向量相似度或 token 匹配分）完全分开：后者走 `--runner pooling`，前者复用生成任务为每个候选构造子请求（`max_tokens=1, n=1`，将 `logprobs` 设为候选标签个数［如传 `[A, B]` 时为 `2`］，将 `logprob_token_ids` 设为调用方提供的标签 token ID 列表）。

下图把生成式评分的三种重归一口径，以及后文实时语音转写（`/v1/realtime`）的 **WebSocket**（双向持久网络长连接）事件状态机合在同一视图里对照：

```wiki-diagram
file: pooling-fig-scoring-and-asr
```

设标签 A、B 在完整词表中的概率分别为 `0.1`、`0.3`，其余词合计 `0.6`。默认 `apply_softmax=true` 时，接口**只在指定标签之间重新归一化**并返回**标签列表第一项**的分数（示意）：

| 计算口径 | 算式 | 返回分数 |
|---|---|---|
| 默认 `apply_softmax=true`（传 `[A, B]`） | $0.1 \div (0.1 + 0.3)$ | **$0.25$** |
| 只传一个分数有限的标签 `A` | $0.1 \div 0.1$ | **$1.0$**（仅因单标签归一，不表示确信答案正确） |
| `apply_softmax=false`（`raw_logprobs` 模式） | $\exp(\ln 0.1)$ | **$0.1$**（完整词表概率；若服务为 `raw_logits`，$\exp(2)\approx 7.389$ 不再是概率） |

使用生成式评分须注意四条硬边界：

- **拼接不补空格与模板**：文字 `query` 与 `items` **分别分词后直接拼接编号**（`item_first=false` 拼 `query+item`，`true` 交换顺序），中间不自动补空格、分隔符或聊天模板；`add_special_tokens=true` 仅对文字 `query` 生效，文字 `item` 不补特殊 token，直接传编号保持原样。
- **超长截断与返回结构**：拼接超长时保留最前面 `max_model_len - 1` 个编号（留 `1` 个输出位），调用前需避免尾部问题或候选被截掉；成功响应按输入顺序返回 `data[i].index` 与 `score`（不自动按分重排、不返回整张标签概率表）并汇总 `usage`。
- **单 token 标签与上限**：标签编号须来自当前模型分词器且为单枚 token（不能用首 token 冒充多 token 词串），数量同时受 `--max-logprobs` 与 `logprob_token_ids` 最多 `128` 项限制。
- **MTP 与成本边界**：每个候选仍须跑完整提示词前向；使用 **MTP**（多 token 预测投机解码）还要确认所选后端能返回 `logprob_token_ids` 指定的标签（详见[采样进阶](sampling-advanced.md#logprobs-四模式扁平容器与指定编号查询)），不要在未验证的 MTP 实例上依赖此路由。

## Encoder-Decoder 与 Whisper ASR 路径

另一类典型的非纯自回归解码模型是 **Encoder-Decoder**（以语音识别模型 **Whisper** 为代表，`model_config.is_encoder_decoder == True`）。它在推理引擎里分两段协同：

1. **音频编码段（Encoder）**：输入音频梅尔频谱（把声音波形转换成贴近人耳频率感知的二维时频图）经 **CNN**（卷积神经网络）与双向 Transformer 编码器算出定长或变长声学特征序列（例如 Whisper 30 秒音频对应 `1500` 帧编码特征）。
2. **交叉注意力解码段（Cross-Attention + Decoder）**：在首轮解码前，编码器输出经投影写入专属于 `AttentionType.ENCODER_DECODER` 的交叉注意力 KV Cache 槽位。注意 `vllm_ascend/attention/attention_v1.py` 中的关键特判：常规自注意力写入缓存时会把 `key`、`value` 和 `slots` 按 `[:attn_metadata.num_actual_tokens]` 截断成当前解码步长，但交叉注意力缓存装的是**整段编码器输出**而非当前解码 token，因此即使当前状态是 `PrefillNoCache`，交叉注意力或读取共享 KV 的分支也不能按普通无缓存预填充处理。当 `self.attn_type == AttentionType.ENCODER_DECODER` 时必须保留完整 `key / value / slots` 写入，绝不能按解码步长截断。
3. **昇腾图模式自动降级**：由于编码器与解码器长度解耦且交叉注意力路径未接入全图捕获，`vllm_ascend/platform.py` 在配置检查阶段会自动拦截：`is_encoder_decoder` 为真且 `cudagraph_mode` 不是 `NONE` 或 `PIECEWISE` 时，直接回退为 `PIECEWISE`（开了 `VLLM_COMPILE` 时）或 `NONE`（未开编译时），并打印一次日志提示。

### 语音文件上传（`/v1/audio/*`）与实时转写（`/v1/realtime`）入口

语音识别的在线接口分为“先收整份文件”与“实时分段流”两条路（聊天消息里的音频另走[多模态输入](multimodal-inference.md#预计算媒体向量视频帧元数据与音频预处理边界)；具备聊天音频、文件转写、实时转写三者之一不会自动获得另外两个）：

- **文件上传（`/v1/audio/transcriptions` 与 `/v1/audio/translations`）**：通过 `multipart file`（HTTP 多部分文件表单）上传，默认 `response_format="json"`、`stream=false`、`use_beam_search=false`、`n=1`（beam 模式下表束宽）、`temperature=0.0`。传 `text` 在非流式路由仍包成 JSON；`verbose_json`（需时间戳能力）与 `diarized_json`（需说话人区分）均不支持流式；`use_beam_search=true` 亦不能配流式。上传上限由 `VLLM_MAX_AUDIO_CLIP_FILESIZE_MB`（默认 `25`，按 MiB 计）控制，解码另受默认 `600s` 时长与 `256 MiB` 容量上限约束；长音频支持切分的模型会进入静音切分分支。
- **实时转写 WebSocket（`/v1/realtime`）**：固定要求 **PCM16（16 位未压缩线性脉冲编码调制）/ 16 kHz / 单声道** 经 **base64**（将二进制字节转为纯文本字符的编码）发送（不可直接 base64 MP3）。每秒单连续缓冲原始数据为 $16{,}000 \times 1 \times 2\text{ B} = \mathbf{32{,}000\text{ B}}$，base64 后为 $\lceil 32{,}000 \div 3 \rceil \times 4 = \mathbf{42{,}668}$ 字符（另计 JSON 与分块补齐）。事件时序严格区分普通与结束提交：先收 `session.created` → 发 `session.update` 校验模型（此前 commit 报 `model_not_validated`）→ 发普通 `input_audio_buffer.commit` **启动生成** → 逐段 `input_audio_buffer.append` → 发 `input_audio_buffer.commit`（`final=true`）**仅放结束标志**，期间收取 `transcription.delta` 与 `transcription.done`。

## 池化、评分与语音服务边界核对

部署 Embedding / Reranker 池化服务、生成式评分接口或 Whisper 语音转写时，最容易在分块限制、掩码配置、标签上限与图模式降级这五处踩坑：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
|---|---|---|
| **对纯生成架构强传 `--runner pooling`** | 默认 `--convert auto` 会对支持的生成架构自动转成 `embed`；仅当无可用转换或显式关闭转换时触发拦截 | 无法转换时 `ModelConfig` 初始化直接报错；若想用生成模型按下一词概率重排，改走 `POST /generative_scoring` |
| **`CLSPool` / `MeanPool` 遭遇分块预填充** | 长文本被 Chunked Prefill 拆为多个调度步，触发 `pooling_cursor.is_partial_prefill()` | 直接抛 `RuntimeError: partial prefill is not supported with CLS/MEAN pooling`；调大 `max_num_batched_tokens` 覆盖单条最大长度 |
| **`POST /generative_scoring` 参数与 MTP 边界** | `items` 为空、标签越界或超 `--max-logprobs` / `128`、`priority` 越 64 位有符号整数；另注意 MTP 路径尚未端到端贯通 `logprob_token_ids` 采集 | 前述非法参数在入口校验拒绝，而 MTP 场景不会被参数校验直接拦下但存在结果未采集风险；`apply_softmax=false` 时务必配 `--logprobs-mode raw_logprobs`，避免把 `raw_logits` 指数误当概率 |
| **语音上传上限与流式组合拒绝** | 文件超 `VLLM_MAX_AUDIO_CLIP_FILESIZE_MB`（默认 `25 MiB`）或解码超 `600s` / `256 MiB`；`verbose_json` / `diarized_json` / `use_beam_search` 配 `stream=true` | 报 `Maximum file size exceeded` 或组合校验拒绝；实时流 `/v1/realtime` 须先发 `session.update` 否则报 `model_not_validated`，且必须送 PCM16 16 kHz 单声道 |
| **Encoder-Decoder 开启全图捕获** | `is_encoder_decoder=True`（如 Whisper）配置 `FULL` / `FULL_DECODE_ONLY` | `NPUPlatform` 不报错，打印日志并自动降级为 `PIECEWISE` 或 `NONE`，勿误判为全图生效 |

## 对照源码

### 怎么开

- **启动 Embedding / Reranker / Reward 池化服务**：在 `vllm serve` 中指定 `--runner pooling`（多数标准架构亦可留默认 `--runner auto` 自动识别），并通过 `--pooler-config '{"seq_pooling_type": "MEAN", "use_activation": true}'` 按需覆盖默认池化策略（末端 L2 归一化改由 `use_activation` 控制）；调用 `/v1/embeddings`、`/classify`、`/score`、`/rerank` 或 `/pooling`[C6]。
- **调用生成式评分**：向支持生成任务的服务发 `POST /generative_scoring`，JSON 顶层传 `query`（文本或编号列表）、非空 `items` 与单 token `label_token_ids`；可选 `apply_softmax=true`、`item_first=false`、`add_special_tokens=true`、`priority=0`[C11]。
- **启动 Whisper 等 Encoder-Decoder 服务与语音接口**：直接传入 Whisper 模型路径，引擎自动识别 `is_encoder_decoder = True` 并在昇腾上自动收敛图模式至 `PIECEWISE` 或 `NONE`[C24]。文件转写/翻译走 `/v1/audio/transcriptions` 与 `/v1/audio/translations`；实时转写连接 `/v1/realtime`，按 `session.update` → 普通 `commit` → `append` → `commit(final=True)` 顺序通信[C16]。

### 源码位置

- **算法原论文、官方指南与推导**：BERT 与 Whisper 原论文见来源 1–2 [S1][S2]；生成式评分、池化打分与语音转写官方指南分别见来源 3–5 [S3][S5]。文中 `MeanPool` `16 MiB` 分块容量核算、生成式评分 `0.25 / 1.0 / 0.1` 算例与实时音频每秒 `32,000 B` / `42,668` base64 字符均按定义直接推导 [D]。
- **上游 Pooling、生成式评分与语音入口（`vllm@62d4bc3c`）**：`PoolerConfig`、`CLSPool`/`LastPool`/`MeanPool`（含 `16 MiB` 分块与 `is_partial_prefill()` 拦截）、激活与 `--runner pooling` 校验见来源 6–9 [C7]；`/generative_scoring` 路由、编号拼接、重归一与准入检查见来源 10–12；pooling 工厂、语音上传限量/解码上限与 `/v1/realtime` 事件机见来源 13–17 [C14]。
- **昇腾掩码分岔、融合算子与 Encoder-Decoder 适配（`vllm-ascend@4fdaeb39`）**：A2/A3/950DT 双向 `causal=False` 返回 `None`、`310P` `FRACTAL_NZ` 掩码、双向 `npu_fusion_attention`、`ENCODER_DECODER` 整段 KV 写入、`NPUModelRunner.pool` 委派上游 `PoolingRunner.pool`[C23][C25] 以及图模式降级见来源 18–24 [C18][C20]。
