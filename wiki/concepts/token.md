---
id: token
legacyAnchors:
  落到-glm-双机分词器词表和-r1-的入口: 落到标准部署与模型变体边界
  glm-的分词器是字节级-bpe: 字节级-bpe-怎样一步步切出-token
  编号要落在-154880-行之内: qwen3-8b-标准主基线151936-词表与入口交接
  r1-在入口拿到了什么: 落到标准部署与模型变体边界
  再交给某一个引擎等待调度: qwen3-8b-标准主基线151936-词表与入口交接
  glm-53-flash-双机与-r1-案例边界154880-词表与入口流转: 落到标准部署与模型变体边界
  怎么开: 入口分词参数与请求校验边界
  会报什么错: 入口分词参数与请求校验边界
  开销和什么时候别开: 入口分词参数与请求校验边界
  入口控制参数起步配方与报错拦截: 入口分词参数与请求校验边界
  生产边界与防坑速查表: 入口分词参数与请求校验边界
  常见误解: 落到标准部署与模型变体边界
  token-是什么: 文字进模型前为什么要先切成整数编号
title: Token 与分词：从文本消息、chat_template 到模型编号序列
type: concept
origin: gap
summary: >-
  模型用整数编号表示文本片段。输入时，分词器把一段话切成 token 并查出编号。输出时，几个编号有时要凑在一起才显示得出一个字。
aliases:
  - 词元
  - 令牌
  - 字块
  - token id
  - 分词器
  - tokenizer
  - 分词
  - 词表
  - 对话模板
  - 聊天模板
  - chat template
  - BPE
  - Byte Pair Encoding
  - Tokenization
  - 字节级 BPE
  - '--tokenizer'
  - tokenizer_mode
  - tokenizer-mode
  - '--tokenizer-mode'
  - 分词器模式
  - chat_template
  - chat-template
  - '--chat-template'
  - limit_mm_per_prompt
  - '--limit-mm-per-prompt'
  - add_generation_prompt
  - add_special_tokens
  - continue_final_message
  - chat_template_kwargs
  - truncate_prompt_tokens
  - truncation_side
  - eos_token_id
  - bos_token_id
chapters:
  - '01'
order: 20
sources:
  - 'https://huggingface.co/docs/transformers/tokenizer_summary'
  - 'https://huggingface.co/docs/transformers/chat_templating'
  - 'https://arxiv.org/html/1508.07909v5'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'vllm@ced6857a:vllm/renderers/hf.py#L263-L315'
  - 'vllm@ced6857a:vllm/renderers/hf.py#L753-L885'
  - 'vllm@ced6857a:vllm/renderers/params.py#L127-L566'
  - 'vllm@ced6857a:vllm/tokenizers/registry.py#L33-L275'
  - 'vllm@ced6857a:vllm/tokenizers/hf.py#L115-L150'
  - 'vllm@ced6857a:vllm/v1/engine/input_processor.py#L440-L555'
  - 'vllm@ced6857a:vllm/v1/engine/detokenizer.py#L31-L180'
  - 'vllm@ced6857a:vllm/v1/engine/async_llm.py#L361-L525'
  - 'vllm@ced6857a:vllm/entrypoints/openai/chat_completion/protocol.py#L278-L1010'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/utils.py#L98-L140'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1279-L1470'
  - 'https://github.com/deepseek-ai/deepseek-recipe/blob/935817c66f5d6e64838f419692545f06787e485f/docs/tokenizer.md'
  - 'https://github.com/huggingface/tokenizers/blob/afaae088837b277c19f90604a1111a272838857b/tokenizers/src/models/bpe/model.rs#L475-L520'
  - 'https://github.com/huggingface/tokenizers/blob/afaae088837b277c19f90604a1111a272838857b/tokenizers/src/tokenizer/added_vocabulary.rs#L242-L316'
  - 'raw:sha256-18af2b334f83526e141288bc158cd9c96a87167e8bdc8ee60da39ec7fca173f2.md#L1-L4362'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L135-L153'
  - 'vllm@62d4bc3c:vllm/v1/structured_output/__init__.py#L86-L103'
  - 'vllm@ced6857a:vllm/v1/engine/__init__.py#L107-L133'
  - 'vllm@ced6857a:vllm/entrypoints/openai/chat_completion/serving.py#L570-L915'
  - 'vllm@ced6857a:vllm/config/model.py#L695-L712'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: request-overview
    kind: builds-on
    note: 承接请求全景鸟瞰的第 1 件事与第 4 件事，拆解真实模型怎样把对话渲染、切块成整数编号，又怎样把输出编号还原为文字
contradicts: []
updated: '2026-12-12'
rawSources:
  - raw/sha256-18af2b334f83526e141288bc158cd9c96a87167e8bdc8ee60da39ec7fca173f2.md
  - raw/sha256-a286cea73b40ebc9285e52549c14c6266494637fdb983122a87632839080a589.md
---

## 文字进模型前，为什么要先切成整数编号？

上一站[穿过模型全景](request-overview.md)把「我喜欢」写成了 `[0, 2]`。为什么「喜欢」两个字只占一个位置？如果换成一个很少见的汉字，它会不会反过来占两个位置？

模型不能直接拿汉字参与矩阵运算。文本经过必要的模板处理后，**分词器（tokenizer）**先把它切成离散片段（**token**，词元），再到**词表（vocabulary）**里逐块查出整数编号（token ID）。为了看清分词器怎样决定在哪里切开，我们暂时换一句八个字的话「推理引擎怎么工作」，并用一套能从字节逐步合并的示意词表（这里出现的编号只用于这次字节分词实验，不再沿用上一站的六项小词表）：

```wiki-diagram
file: token-intro
```

上图用教学示意设定把「推理引擎怎么工作」切成「推理」「引擎」「怎么」「工作」`4` 块，查出 `[9123, 40517, 2256, 1180]`。词表在训练分词器时定死，并与模型权重配套发布（目录结构见 [HuggingFace 模型目录解剖](hf-model-anatomy.md#模型目录文件地图启动时谁读哪份文件)）；不同模型家族的整数编号语义完全绑定各自词表与权重，绝不可跨模型互换，否则从[嵌入（embedding）](embedding.md)表里抽出的就是错误向量行。

一块 token 不一定等于一个汉字或一个英文单词：它可以是常用双字词、子词词根、标点空白，甚至只是生僻字或 emoji 的半截字节（字数与 token 数之间不存在固定换算比例）。切出的 `4` 个 token 按先后排在位置 `0`、`1`、`2`、`3`。整数编号本身只是词表里的行下标，不能直接做加减乘除，下一站要按编号去嵌入表抽出一行浮点向量再送入[矩阵乘](matmul-and-weights.md)。先把三个极易混淆的对象分开：

| 对象 | 回答什么问题 | 在推理过程中怎样变化 |
| --- | --- | --- |
| **Token ID（词元编号）** | 这是词表字典里的哪一项？（受词表行数 `vocab_size` 约束） | 离散整数；同一编号可在一条序列里重复出现，且编号相近不代表词义相近 |
| **序列位置（`positions`）** | 这块文本排在当前序列第几处？（受上下文上限 `max_model_len` 约束） | 从 `0` 起连续递增，重复出现的同一编号也各自占独立位置 |
| **嵌入向量（embedding）** | 模型第 1 层从哪一排浮点数开始计算？ | 按编号查表取出初始向量，穿过各层后融入上下文不断变换 |

注意分词器记录的条目数与模型 `config.json` 里的 `vocab_size` **不一定相等**：像 `Qwen3-8B` 会在权重矩阵末尾预留分词器日常切分从不产出的扩展行，而部分多模态分词器则会携带超出语言模型词表的媒体占位编号。

## 为什么不按整词或单个字切，而要切成子词？

词表行数 $V$ 与序列长度 $S$ 是一对互相牵制的工程变量：

- **词表 $V$ 决定模型首尾两张大矩阵的行数**：输入端 `embed_tokens` 与输出端 [lm_head](lm-head.md) 都要给全部 $V$ 项各留一行。以 `Qwen3-8B`（$V = 151,936$，$H = 4,096$，`tie_word_embeddings = false`）为例，仅首尾两张词表矩阵就占 $2 \times 151,936 \times 4,096 \approx 1.24\text{B}$ 参数。
- **序列长度 $S$ 决定前向处理的位置数与历史缓存规模**：标准全注意力模型的 [KV cache](kv-cache.md) 随 $S$ 线性增长（混有[线性注意力层](linear-attention.md)的架构中，线性层按请求存定长状态，需按层区分）。

仍拿「推理引擎怎么工作」这 `8` 个汉字（UTF-8 下常用汉字每字 `3` 字节，总计 $8 \times 3 = 24$ 字节）对比四种切分粒度：

| 切分粒度 | 本句切分结果（示意） | 切出的序列长度 $S$ | 词表规模 $V$ 与生僻词表现 |
| --- | --- | --- | --- |
| 按单字节切 | `24` 个独立 UTF-8 字节 | `24` 个 token | 仅需 `256` 项即可覆盖任意有效 UTF-8 文本，但序列拉长 `6` 倍 |
| 按单字/字符切 | `推｜理｜引｜擎｜怎｜么｜工｜作` | `8` 个 token | 需收录数万至十余万字符，序列仍偏长，未收录字符仍退回未知符 |
| **按子词切（主流方案）** | `推理｜引擎｜怎么｜工作` | **`4` 个 token** | 十余万项（如 `Qwen3-8B` 为 `151,936`）；高频词成整块，生僻词拆成小片段[^subword-algos] |
| 按完整词/短语切 | 若收录「推理引擎」则仅 `3` 块 | `3` 个 token | 词表极度膨胀，遇到新造词、专名或拼写变体只能退回未知标记 |

[^subword-algos]: **三类子词学习算法**：**BPE** 从最小单元出发按相邻共现频次逐轮向上合并（Sennrich 等人引入神经机器翻译）；**WordPiece** 改按提升语料似然度的比值挑选合并对；**Unigram** 则从大词表出发逐步裁剪并按概率选切分路径。

## 字节级 BPE 怎样一步步切出 token？

主流多语种大模型（如 `Qwen3` 系列）普遍采用**字节级 BPE（Byte-level Byte Pair Encoding，字节对编码）**，分三步把原始文本变成整数序列：

1. **底层原子（`256` 种 UTF-8 单字节兜底）**：UTF-8 编码下 ASCII 字符占 `1` 字节，常用汉字占 `3` 字节（如「推」为 `E6 8E A8`，「理」为 `E7 90 86`）。字节级 BPE 把全部 $2^8 = 256$ 个单字节收入基础词表，**任何合法 UTF-8 文本（含生僻字与 emoji）最差都能退回单字节表示，无需 `<unk>` 未知词标记**。
2. **合并围栏（正则预切分 pre-tokenization）**：合并前先按字符类别切成互不跨越的小段——连续汉字与字母成段，数字按固定位数切开（`Qwen3` 按单数字切，部分模型按最多 `3` 位切），标点与空白单列，英文 `'s`/`'ll` 单列，词前紧邻的一个空格常并入后续段（如 `"hello world"` 切成 `"hello"` 与 `" world"`；按最多 3 位数字示意，「工作了2048秒。」预切成 `工作了`、`204`、`8`、`秒`、`。` 共 `5` 段）。
3. **优先级循环合并**：训练分词器时按相邻频次生成合并表（行号越前优先级越高；`tokenizer.json` 除最终词表与合并表外，还一并存放预切分器、解码器与 `added_tokens` 配置）。推理时每轮合并当前排名最高的一对相邻块，每并 `1` 次总块数减 `1`：

```wiki-diagram
file: token-bpe
```

顺着上图追踪「推理」（`E6 8E A8 E7 90 86` 共 `6` 个单字节块）：第 1 轮 `E6 + 8E` 命中规则 1（剩 `5` 块）；第 2 轮 `E7 + 90` 优先级高于 `E6 8E + A8`，先并出 `E7 90`（剩 `4` 块）；第 3、4 轮合成「推」「理」（剩 `2` 块）；第 5 轮合成「推理」（剩 `1` 块）查得示意编号 `9123`。推广到整句 `8` 个汉字，剩余词元数满足单步守恒：

$$N_{\text{tok}} = N_{\text{byte}} - M_{\text{char}} - M_{\text{word}} = 24 - 16 - 4 = 4$$

| 处理阶段 | 序列中的当前切块状态 | 发生合并次数 | 当前剩余块数 |
| --- | --- | --- | --- |
| 初始转成 UTF-8 字节 | `8` 个汉字各自拆成 `3` 个单字节 | `0` 次 | `24` 块 |
| 字内字节合并成单字 | 每个汉字内部合并 `2` 次（$8 \times 2 = 16$） | `16` 次 | `8` 块 |
| 相邻单字合并成双字词 | `推理｜引擎｜怎么｜工作` 成对合并 | `4` 次 | `4` 个 token |
| 查词表映射为整数序列 | 对照词表输出最终 `prompt_token_ids` | — | `[9123, 40517, 2256, 1180]` |

若遇到语料罕见的生僻字，合并会在半途停下：例如「犇」（`E7 8A 87`）若只命中 `E7 + 8A` 而无后续合并项，就会停在 `E7 8A` 和 `87` 两个“半字字节 token”上。只要锁死预切分正则与合并表并关闭训练期随机切分（BPE dropout），同一文本切出的编号序列严格确定可复现。

## 聊天消息：先套模板，再分词

只发「推理引擎」四个字，为什么服务端会数出比两个 token 更多的位置？沿用开头的切法，「推理」和「引擎」各占一格。调用 `/v1/chat/completions` 时，聊天模板（`chat_template`）会先标明谁在说话、消息到哪里结束、接下来轮到谁回答。分词器把这些标记和正文一起编码。

```wiki-diagram
file: token-template-positions
```

在这个简化示例里，模板多占了 6 格，`prompt_len` 从 2 变成 8。每格都能在原有词表里查到编号，所以**序列多了 6 个位置，词表一行也没增加**。实际多出几格，要数所用模板和分词器最终给出的编号。

以 `Qwen3-8B`（`vocab_size = 151936`、`bos_token_id = 151643`［`<|endoftext|>`］、`eos_token_id = 151645`）的 ChatML 模板为例，配套的 Jinja 脚本为每条消息加上开头 `<|im_start|>角色\n`（`<|im_start|>` 编号为 `151644`，并非 BOS）和结尾 `<|im_end|>\n`（`<|im_end|>` 编号为 `151645`）。`add_generation_prompt=True` 时末尾自动补 `<|im_start|>assistant\n`，并由 `enable_thinking` 等模板变量控制 `<think>...</think>` 前缀。

注意**占独立词表编号不等于 `special=true`**。许多思考模型将 `<|im_start|>` / `<|im_end|>` 标为 `special=true`，却把 `<think>` 作为新增词元（added token）标为 `special=false`，以便 `skip_special_tokens=true` 反分词时隐去角色控制符而保留思考标签。

普通聊天请求由前端 `API Server` 完成文本编解码。传到后端核心调度与执行进程 `EngineCore` 后，这段提示词以整数编号参与调度和查表。进程间还会传请求 ID 和采样参数。结构化输出是个例外，引擎在未跳过分词器初始化时也能使用分词器来约束生成。下图只追踪文本与编号的转换。

```wiki-diagram
file: token-specimen-chat-pipeline
```

排查对话长度与编码差异时，牢记三条主机侧规则：

1. **`prompt_len` 统计的是套完模板后的完整编号序列**：系统提示、历史多轮消息、全部 `<|im_start|>` / `<|im_end|>` 边界符与助手引导符均计入 `prompt_token_ids`；只数最新一句用户裸文本永远对不上服务端校验长度。
2. **一步直出编号，防二次编码重塞 BOS（序列起始符）**：`safe_apply_chat_template` 默认以 `tokenize=True` 直出扁平 `list[int]`（未显式指定 `return_dict` 时设为 `False`，以兼容 Transformers v5）。线下若先用 `tokenize=False` 拿文本再调 `tokenizer.encode(...)`，必须传 `add_special_tokens=False`，否则在自动前置 BOS 的分词器（如 LLaMA 系列；Qwen3 分词器默认不自动补 BOS）上会重复插入 BOS，改变长度并令前缀缓存（Prefix Caching，按输入编号块哈希复用历史 KV 的机制）哈希发生变化。对比两次编码还要固定消息正文、分词器版本、模板文本和模板变量。
3. **无模板目录调对话接口直接拒收**：`resolve_chat_template` 依次尝试「显式参数/命名模板 → `tools is None` 时的 `AutoProcessor` → `AutoTokenizer` → 内置回落模板」，四级皆空（常见于裸基座目录）即抛 `ChatTemplateResolutionError`。

## 生成的编号怎样变回文字？

NPU 每步经 [lm_head](lm-head.md) 打分与 [sampling](sampling.md) 选出 `1` 个新整数编号后，一边追加进上下文供下一步 Decode 使用，一边交给前端 `OutputProcessor` 的增量反分词器 `IncrementalDetokenizer.update`（快速路径走 `FastIncrementalDetokenizer.decode_next`）按 UTF-8 字节流拼回文字。

因为单个 token 可能只装了半个汉字的字节，反分词器必须维护字节缓冲。沿用「推理」与生僻字「犇」（`E7 8A 87`）走一遍流式输出：

| 第几个输出 token（示意） | 查词表还原出的字节 / 标记 | 缓冲区暂存未吐出的字节 | 客户端屏幕新增的可见文字 |
| --- | --- | --- | --- |
| 步 1（编号 `9123`） | `E6 8E A8 E7 90 86` | 无 | `推理` |
| 步 2（编号 `148201`，半字片段） | `E7 8A` | `E7 8A` | 无（不足完整 UTF-8 字符，暂存防乱码） |
| 步 3（编号 `135`，补齐末字节） | `87` | 无 | `犇`（与暂存的 `E7 8A` 凑齐 `3` 字节后吐出） |
| 步 4（`EOS 151645`，`<|im_end|>`） | 结束控制符（命中判停） | 无 | 无（默认跳过停止符文字解码，但仍记入内部 `self.token_ids`） |

这里生成了 4 个编号 `[9123, 148201, 135, 151645]`，界面却只有 2 次可见文字更新。除多字节拼字外，`check_stop_strings` 还会为匹配停止串暂扣文字。默认 `include_stop_str_in_output=False` 时，末尾停止符可记入 `skipped_stop_token_id` 和 `self.token_ids`，但不显示 `<|im_end|>`。流里还可能有角色、用量和 `[DONE]` 事件。核对输出长度要数生成的编号，不能数 [SSE 事件](streaming-output.md)。

同时分清三个长度参数：**`prompt_len`** 是套完模板后的输入 token 数；**`max_tokens`** 限制本次最多新生成多少个输出 token；**`max_model_len`** 限制单条请求「输入 + 输出」的总位置上限。下图把流式字节缓冲、停止符跳字与下文词表双边界校验并排汇总：

```wiki-diagram
file: token-fig-detokenizer-vocab-bounds
```

回到开头的六项小词表，「我喜欢」占两个位置，编号是 `[0, 2]`。接下来在 [Embedding](embedding.md) 这一站，模型怎样把这两个整数变成能参加计算的两排数？

## 落到标准部署与模型变体边界

### Qwen3-8B 标准主基线：151936 词表与入口交接

`Qwen3-8B` 的 `config.json` 定义 `"vocab_size": 151936`、`"bos_token_id": 151643`、`"eos_token_id": 151645` 与 `"tie_word_embeddings": false`（交互演示见[模型探索 3D 第 1 步：输入分词](#/model?view=play&step=1)）：输入 `embed_tokens` 与输出 `lm_head` 在 NPU HBM 中各占一张 $151,936 \times 4,096$ 的 BF16 矩阵（单表约 `1.16 GiB`，合计 `2.32 GiB`，见 [HF 模型目录解剖](hf-model-anatomy.md#词表与首尾共享vocab_sizetie_word_embeddings-与权重核对)；`Qwen3-0.6B` 靠 `tie_word_embeddings: true` 省去一半）。

`Qwen3` 也是源码中典型的“模型词表大于分词器日常编码上界”模型，入口与采样按各自用途采用不同上界：

1. **请求入口双界兼容校验**：在 `v0.30.0` 中，只有传入非空编号序列且分词器已初始化，`InputProcessor._validate_model_input` 才拦截负数（`min_input_id < 0`），并取分词器最大编号 `tokenizer.max_token_id`（`HfTokenizer` 取词表最大 ID 与 `tokenizer.vocab_size` 较大值）和模型词表末行 `model_vocab_size - 1` 的较大上界：

$$0 \le \text{token\_id} \le \max(\text{tokenizer.max\_token\_id},\; \text{model\_vocab\_size} - 1)$$

满足上述前提时，越界编号在主机入口触发 `Token id … is out of vocabulary`。跳过分词器初始化时，调用方要自行校验编号。采样侧则按用途区分：白名单 `allowed_token_ids` 直接索引 `logits` 列，按 `0 <= id < model_vocab_size` 校验；禁用词 `bad_words` 经分词器编码后按 `0 <= id <= tokenizer.max_token_id` 校验。
2. **提示词编号的交接**：校验通过后，`AsyncLLM.add_request` 在前端登记反分词器状态并经跨进程消息队列 ZMQ（ZeroMQ）将整数序列发往 `EngineCore`；待排上预算后，昇腾 `NPUModelRunner._prepare_inputs` 才在[设备内存](device-memory.md)（HBM）构造 `input_ids` 与 `positions` 张量送入[嵌入查表](embedding.md)。注意入口只有 `4` 个 token 整数仅代表序列占 `4` 个位置，NPU 显存仍需常驻数 GiB 模型权重、分页 KV 块池与前向激活，切勿把主机整数个数当作设备显存开销。

### DeepSeek Recipe：控制标记与用户文字怎样分开

如果用户在提问正文里原样敲出某个控制标记字符串（例如请模型解释该标记的含义），怎样防止它被误当成角色切换符导致提示词注入？独立协议库 DeepSeek Recipe 的做法是在 `render_conversation` 渲染提示词时显式返回**真实控制标记字节区间 `special_ranges`**：编码器仅在这些字节区间内匹配特殊控制编号，用户普通文本一律跳过特殊词表按常规子词切分（必须绑定配套 `tokenizer`，未绑定时 Rust 侧报 `MissingTokenizer`，Python 侧抛出运行时错误。排查时逐项比较渲染文本、特殊标记区间和最终编号。输出侧隔离见[编号流与文本流](streaming-output.md#deepseek-recipe编号流与文本流的边界不同)）。至于带 `ignore_merges` 直查、`154,880` 三段式词表（18 个特殊词元、18 个普通新增词元、24 个预留行）、多个结束符与 R1 的 16 个输入编号的异构案例，见独立分册：[GLM-5.3-Flash 词表进出与分段采样](glm-5-3-flash-mhc-and-moe.md#词表进出与分段采样154880-词表并行共享-lm_head-与-mtp-验证)。

## 入口分词参数与请求校验边界

服务启动时默认从 `model` 路径自动加载配套分词器与对话模板；需显式覆盖时使用以下两类典型启动配置：

1. **标准对话模型单卡启动（自动读取模型目录 `chat_template` 与 `Qwen3-8B` 词表）**：

```bash
vllm serve /models/Qwen3-8B \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85 \
  --max-model-len 32768
```

2. **裸基座目录显式挂载外部 Jinja 模板**：

```bash
vllm serve /models/Qwen3-8B-Base \
  --tokenizer-mode auto \
  --chat-template /etc/vllm/chatml.jinja \
  --gpu-memory-utilization 0.85 \
  --max-model-len 16384
```

围绕 CLI 启动参数、请求 JSON 顶层控制字段与超长截断的精确规则及高频报错如下（请求级模板与 `content` 格式另见 [API 入口](api-server-entry.md#怎么开)）：

| 参数 / 字段 | 默认值与生效机制（`v0.30.0` 主基线） | 互斥关系与高频报错文案 |
| --- | --- | --- |
| **`--tokenizer` / `--tokenizer-mode`** | `tokenizer=None`（跟随 `model`）；`mode="auto"`（部分内置模型先由 `ModelConfig` 选专属模式。常规路径含 `tekken.json` / `tokenizer.model.v*` 选 `mistral`，其余回落 `hf`；`v0.30.0` 含 `slow`，`v0.32.0rc+` 已移除） | 替换分词器路径须与权重词表严格配套；未注册模式报 `No tokenizer registered for tokenizer_mode=...`；`slow` 配 `use_fast=True` 报 `Cannot use the fast tokenizer in slow tokenizer mode.` |
| **`--chat-template`** | `None`（按四级顺序回落）；传参时先按文件路径读取，打不开且含 `{` 或换行时按 Jinja 字面量解析，否则查内置模板 | 像路径却不存在报 `appears path-like, but doesn't exist` 或 `looks like a file path, but it failed to be opened`；四级皆空抛 `ChatTemplateResolutionError` |
| **`add_generation_prompt` / `continue_final_message`** | 请求顶层字段（不进 `SamplingParams`）：Chat 默认 `true` / `false`；请求 `chat_template_kwargs` 覆盖服务默认变量，再由两个顶层字段覆盖同名键，最后按模板声明过滤。传 `reasoning_effort` 而未传 `enable_thinking` 时，后者取 `reasoning_effort != "none"` | 续写最后一条 `assistant` 消息须显式设 `continue_final_message=true` 且 `add_generation_prompt=false`；同为 `true` 报 `Cannot set both continue_final_message and add_generation_prompt to True.` |
| **`add_special_tokens`** | Chat 默认 `false`，Completions 默认 `true` | Chat 路径经 `safe_apply_chat_template` 一步直出 IDs，单改此项不会二次补 BOS；线下两步编码须显式传 `False` |
| **`truncate_prompt_tokens` / `truncation_side`** | 默认均为 `None`（超长直接拒收）；正整数 $N$ 最多留 $N$ 个输入 token，`-1` 自动取满当前可用输入预算（如 `max_model_len=12`、输出 `4` → 预算 `8`）；`truncation_side=None` 时继承 `tokenizer.truncation_side`（无 `tokenizer` 时退回保留开头切片；`left` 留尾部、`right` 留开头） | 传 `0` 截空被拒，传大于可用输入预算的值或非法方向直接报错；仅文本超字符估算上界 `max_input_chars` 且显式指定方向时才按该方向预裁文本，不省主机 CPU 分词开销，多模态截断不可切碎媒体占位符 |
| **`--limit-mm-per-prompt` / `skip_tokenizer_init`** | 按媒体条目数限流（未列模态默认 `999`）[^mm-embeds-zero]；`skip_tokenizer_init=True` 跳过分词与反分词初始化（在 `v0.30.0` 下仅适用于调用方已自行保证输入编号合法且只需收回整数编号的内部链路） | 负数或条目超限直接拒收（`image=1` 不自动拼图）；空提示词、生成任务 `prompt_len >= max_model_len` 在主机入口校验。编号越界检查还要求已初始化分词器 |

`truncate_prompt_tokens` 字段范围为 `-1` 到 `2^63 - 1`，实际还受输入预算限制。假设编号为 `10…19`，输入预算为 8。设 `-1` 时，`left` 丢掉开头两个，保留 `12…19`，`right` 丢掉末尾两个，保留 `10…17`。显式要求保留 9 个会超过预算而被拒绝。

[^mm-embeds-zero]: **预计算多模态嵌入特例**：开启 `enable_mm_embeds` 直接传入预计算的 `EmbeddingItems` / `DictEmbeddingItems` 时，若对应模态在 `limit_mm_per_prompt` 中设为 `0`，源码存在跳过条目数校验的分支，因此 `0` 不能等同于禁止一切预计算嵌入输入。

## 对照源码

### 源码位置

按请求流向阅读 `v0.30.0` 主基线源码：先看 `vllm/renderers/hf.py` 的 `resolve_chat_template` 与 `safe_apply_chat_template` 如何完成四级模板回落与一步分词，再看 `vllm/renderers/params.py` 的参数合并与截断；接着在 `vllm/v1/engine/input_processor.py` 核对长度与词表上下界校验，经 `AsyncLLM.add_request` 登记输出并交由昇腾 `vllm_ascend/worker/model_runner_v1.py` 准备设备输入张量，最后在 `vllm/v1/engine/detokenizer.py` 查看流式增量字节解码与停词过滤（完整跨进程调用链见[调用链页](request-call-chain.md)，跨四版本演进矩阵详见上方版本切片）。

- **算法与预设模型配置**：子词切分概览、对话模板角色边界与稀有词 BPE 算法依据 Transformers 官方文档与 Sennrich 等人论文[S1][S2][S3]；`Qwen3-8B` 的 `vocab_size=151936`、`bos_token_id=151643`、`eos_token_id=151645` 依据预设模型配置[S4]。
- **前端模板解析、截断与分词器注册（`v0.30.0`）**：四级模板解析、`return_dict=False` 兼容与 `ChatTemplateResolutionError` 见 `renderers/hf.py`[C5][C6]；`truncate_prompt_tokens` / `truncation_side` 切片逻辑见 `renderers/params.py`[C7]；分词器注册表与 `HfTokenizer.max_token_id` 兼容上界见 `tokenizers/registry.py` 与 `tokenizers/hf.py`[C8][C9]。
- **入口门禁、整数判停、昇腾输入准备与流式反分词**：`prompt_len` 长度与双界词表校验见 `input_processor.py`[C10]；`FastIncrementalDetokenizer` 增量 UTF-8 字节缓冲与 `skipped_stop_token_id` 见 `detokenizer.py`[C11]；`AsyncLLM.add_request` 登记与对话协议顶层字段互斥见 `async_llm.py` 与 `chat_completion/protocol.py`[C12][C13]；引擎整数判停 `check_stop` 见 `sched/utils.py`[C14]；昇腾设备侧 `input_ids` / `positions` 准备见 `model_runner_v1.py`[C15]。
- **跨四版本演进（`v0.30.0` → `v0.32.0rc` → `v0.34.0` → `main`）**：`v0.32.0rc` 移除 `slow` 模式与 `return_assistant_tokens_mask`、校验下沉至 `BaseRenderer.validate_token_ids` 并修正 `vocab_size - 1`、昇腾默认切至 MRV2 `input_buffers`，以及 `v0.34.0` 物理移除 MRV1 并新增 `glm5_next` 注册的源码锚点详见上方版本切片。
- **变体、底层实现与口径边界**：DeepSeek Recipe 的 `special_ranges` 与 `MissingTokenizer` 依据其固定文档[S16]；HuggingFace `tokenizers` Rust BPE 合并与 `added_vocabulary` `special` 语义见[S17][S18]；离线核验快照见[S19]；子词合并步数守恒算式由字节数展开[D]，开篇切分编号与生僻字缓冲算例属教学设定，主机侧分词耗时与并发吞吐暂无本站 `Ascend 910B3` 真机实测[A]。
