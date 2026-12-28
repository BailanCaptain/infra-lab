---
id: hf-model-anatomy
title: 读懂 HuggingFace 模型目录与 config.json：从字段认清架构、显存与坑点
type: concept
origin: direct
legacyAnchors:
  为什么启动服务前要先看模型目录: 模型目录文件地图启动时谁读哪份文件
  躲在另外四份配置文件里的首启暗坑: 按危害分级排雷目录级暗坑与上线前-5-秒自检
  完整算账对照qwen3-8b-vs-qwen3-30b-a3b: 完整参数与显存核算对照qwen3-8b-vs-qwen3-30b-a3b
  从静态目录账到-ascend-910b3-真机落盘为什么静态账只是下界: 从静态目录推算到-ascend-910b3-真机落盘为什么静态推算只是下界
  常见误解: 目录字段与首启常见报错核对
  生产边界与防坑速查表: 目录字段与首启常见报错核对
summary: >-
  下载几十 GiB 权重前先读懂 HF 目录五类轻量文件：分清 ModelConfig、API Server 与 NPUWorker 职责，结合 Qwen3 与 910B3 真机核算权重与 KV 显存开销，提前排掉 A2/A3 原生 FP8 静默反量化、head_dim、截断与采样暗坑。
aliases:
  - config.json
  - ModelConfig
  - HuggingFace 模型目录
  - HF 模型目录
  - model.safetensors
  - model.safetensors.index.json
  - tokenizer_config.json
  - generation_config.json
  - safetensors
  - 模型配置文件
  - 权重文件结构
  - 模型目录结构
  - tie_word_embeddings
  - architectures
  - model_type
  - vocab_size
chapters:
  - '07'
order: 15
sources:
  - 'vllm@ced6857a:docs/models/supported_models.md#L1-L80'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/support_matrix/supported_models.md#L1-L151'
  - 'vllm@62d4bc3c:vllm/transformers_utils/config.py#L537-L555'
  - 'vllm@ced6857a:vllm/transformers_utils/config.py#L757-L860'
  - 'vllm@ced6857a:vllm/transformers_utils/config.py#L1138-L1182'
  - 'vllm@ced6857a:vllm/transformers_utils/model_arch_config_convertor.py#L10-L265'
  - 'vllm@62d4bc3c:vllm/config/model.py#L1275-L1302'
  - 'vllm@ced6857a:vllm/config/model.py#L1693-L1782'
  - 'vllm@ced6857a:vllm/config/model.py#L2277-L2367'
  - 'vllm@ced6857a:vllm/config/model.py#L2393-L2544'
  - 'vllm@ced6857a:vllm/sampling_params.py#L690-L719'
  - 'vllm@62d4bc3c:vllm/model_executor/model_loader/weight_utils.py#L620-L647'
  - 'vllm@ced6857a:vllm/renderers/hf.py#L263-L315'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3.py#L100-L103'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3_moe.py#L385-L405'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L82-L116'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/w8a8/fp8_block.py#L17-L34'
  - 'vllm@62d4bc3c:vllm/model_executor/model_loader/default_loader.py#L57-L74'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/utils.py#L163-L265'
  - 'vllm@62d4bc3c:vllm/config/model.py#L2191-L2215'
  - 'vllm@62d4bc3c:vllm/model_executor/model_loader/weight_tying.py#L54-L90'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: request-overview
    kind: builds-on
    note: 先通过请求全景理解词表、层数、隐藏维度和 KV cache 在推理中的作用，再回过头看它们在模型目录里的具体数值定义
  - to: token
    kind: builds-on
    note: tokenizer.json、tokenizer_config.json 与 chat_template 如何把对话渲染并切成 token 编号，详见 token 页
contradicts: []
updated: '2026-12-12'
---

拉完几十 GiB 的 `.safetensors` 权重，直接敲下 `vllm serve` 却三秒报错——不是显存装不下、量化格式昇腾不认，就是服务明明跑起来了，聊两句才发现出厂默认采样或额外停词接管了输出（绝对位置编码的 pooling 模型还可能被 `tokenizer_config.json` 悄悄截短上下文）。

其实 `vllm serve` 启动时并不会一上来就碰那些庞大的权重文件，而是先逐一解析目录顶层那几份只有几 KB 到几 MB 的纯文本 JSON 和模板。动手下载大文件前花两分钟把它们翻一遍，就能按真实上线顺序先定四件事：当前版本认不认这个模型架构、单张昇腾卡放不放得下权重与 [KV cache](kv-cache.md)（保存历史键和值向量的缓存，避免生成每个新词时重算前文）、对话接口会不会缺模板或被截短上下文，以及量化格式是否匹配手头的昇腾芯片代际。

## 模型目录文件地图：启动时谁读哪份文件

一个标准的 HuggingFace 模型目录可以收成五类文件：外层是四堆打开文本编辑器就能读懂的蓝图配置，深处则是几十 GiB 的 `.safetensors` 权重金库和分片索引。先看下面这张立体剖面，把五类文件的空间分工立起来：

```wiki-diagram
file: hf-plate-folder-cutaway
```

启动 `vllm serve` 时，这五类文件并不是交给同一个黑盒，而是按阶段分别进入三个位置：**启动配置解析（`ModelConfig` 与昇腾 `NPUPlatform`）**在前端拉起引擎前先算清架构、长度上限与量化后端，再把整套配置传给 `EngineCore` 与 `NPUWorker`；**前端 `API Server`**（含请求渲染器 `Renderer` 与输入处理器 `InputProcessor`）负责对话模板、分词、默认采样参数与额外停词；**`NPUWorker` 与模型加载器**负责按配置构造模型层并把 `.safetensors` 权重搬上 NPU 显存。开工前先按这份速查表对一遍目录，哪类文件由谁消费、缺失或写偏会出现什么症状，一眼就能定位到责任进程：

| 目录文件 | 谁来读、读什么 | 缺失或写偏了会发生什么 |
| --- | --- | --- |
| `config.json`（Mistral 系常用 `params.json`；多模态语言主干常包在 `text_config` 里） | 启动配置 `ModelConfig` 先解析架构类名、层数、隐藏维度、注意力头、MoE 参数、词表大小、默认精度 `torch_dtype` 与可选 `quantization_config`，再传入 `EngineCore` 与 `NPUWorker` 构造模型层 | 缺文件启动直接失败；漏写 `architectures` 时按 `model_type` 查内置表补救，再查不到须传 `--hf-overrides` 手动指路 |
| `tokenizer.json` / `tokenizer.model`、`tokenizer_config.json`、可选 `chat_template.jinja` | 前端 `API Server` 读取切词规则与对话模板；启动配置 `ModelConfig` 仅对 `runner_type == "pooling"` 且 `position_embedding_type == "absolute"` 的模型（如 BERT/BGE）读取 `model_max_length` 参与长度校验 | 缺对话模板时服务能拉起，但一收 `/v1/chat/completions` 就报模板失败；绝对位置 pooling 模型的 `model_max_length` 填小了会静默截短上下文上限（`Qwen3` 等 RoPE 生成模型不受其截断） |
| `model.safetensors` 或分片文件 + `model.safetensors.index.json` | `NPUWorker` 内的 `DefaultModelLoader` 按索引 `weight_map` 核对分片并加载张量上卡 | 断点续传少下任何一片，加载前立刻抛 `FileNotFoundError`；混放合并权重和分片文件时全靠索引去重，切勿误删 |
| `generation_config.json` | `API Server` 读取出厂采样默认值；`InputProcessor` 读取额外的停词编号 `eos_token_id` | 请求未传采样参数时静默沿用出厂设定；额外 `eos_token_id` 默认与请求停词取并集，可能导致输出提前截断 |
| `quantization_config`（早期 ModelOpt 0.29 放在 `hf_quant_config.json`）与 `quant_model_description.json` | `NPUPlatform` 在加载权重前探测昇腾 ModelSlim 描述文件或读取通用量化配置并执行门禁 | 未显式传 `--quantization` 且存在 `quant_model_description.json` 时自动切入 `"ascend"`；原生 `fp8` 缺逐块动态参数直接拒载，且在 A2/A3 上存在静默反量化陷阱 |

你在[一次请求全景鸟瞰](request-overview.md)里看到的运行时全链路——切出 token（分词器把文字切成的整数编号）、逐层前向与读写 KV cache、末端投影采样——几乎所有张量形状和行为开关，都在启动阶段由这五类文件定好（切词与模板渲染细节见 [token](token.md)）。

## 逐个读懂 config.json：用 Qwen3-8B 与 Qwen3-30B-A3B 算清架构与显存

按字母顺序硬背 `config.json` 里的几十个字段既慢又容易漏重点，按「它回答哪一个部署问题」拆成六组来读最顺手。下面拿全站 `v0.30.0` 主基线的两把教学标尺——稠密模型 `Qwen3-8B` 与稀疏混合专家（**MoE**）模型 `Qwen3-30B-A3B`，再配一个首尾共享词表的小模型 `Qwen3-0.6B`——逐组讲透因果与反直觉暗坑。

### 身份与模型族：architectures、model_type 与多模态 text_config

打开 `config.json`，第一眼先确认“模型代码认不认得这张脸”：

- `Qwen3-8B` 写着 `"architectures": ["Qwen3ForCausalLM"]` 与 `"model_type": "qwen3"`，说明每一层都走普通稠密前馈网络。
- `Qwen3-30B-A3B` 写着 `"architectures": ["Qwen3MoeForCausalLM"]` 与 `"model_type": "qwen3_moe"`，说明前馈网络换成了稀疏路由的多专家结构。

启动时 `vLLM` 优先匹配 `architectures` 列表里的具体类名。如果微调工具导出时漏掉了这一项，配置解析器会退一步按 `model_type` 去内置映射表里反查；实在查不到也不用改磁盘文件，传 `--hf-overrides` 在内存里补上即可。遇到图文或多模态模型时，语言主干的层数、隐藏维度和头数往往嵌套在子对象 `text_config` 里，引擎会自动剥壳提取后再推导尺寸（若剥壳后的 `text_config` 缺少 `num_attention_heads`，会直接抛 `ValueError`）：

```wiki-diagram
file: hf-fig-identity-unpack
```

### 核心尺寸与 GQA：head_dim 不一定等于 hidden_size ÷ num_attention_heads

接下来六项尺寸字段直接敲定每层矩阵的形状，以及每条对话要吃多少缓存：

- `hidden_size`（记为 $H$）：层与层之间传递的隐藏向量宽度。
- `num_hidden_layers`（记为 $L$）：Transformer 纵向堆叠的解码器层数。
- `num_attention_heads`（记为 $n_q$）：查询（Q）注意力头的个数。
- `num_key_value_heads`（记为 $n_{\text{kv}}$）：键（K）和值（V）的头数。只要 $1 < n_{\text{kv}} < n_q$，就是多个 Q 头共享同一组 KV 头的 **GQA**（分组查询注意力，原理见 [GQA](gqa.md)）；如果文件没写这一项，引擎默认令 $n_{\text{kv}} = n_q$，退回传统多头注意力（MHA）。
- `head_dim`（记为 $d_h$）：单个注意力头里每个 Q、K、V 向量的维度。
- `intermediate_size`（记为 $I$）：稠密前馈网络（MLP）中间展开宽度。Qwen3 采用无偏置 SwiGLU 结构，每层包含 `gate_proj`、`up_proj`、`down_proj` 三块线性矩阵。

这一组里藏着上线前最容易**直接少算一半显存**的暗坑：很多老模型满足 $d_h = H / n_q$，但 `Qwen3-30B-A3B` 并不遵守这个习惯。它的 `hidden_size` 是 `2048`、`num_attention_heads` 是 `32`，按旧习惯一除好像是 `64`；可 `config.json` 显式写着 `"head_dim": 128`。也就是说，它的查询投影把宽度从 `2048` 主动拉宽到了 $32 \times 128 = 4096$。

架构转换器在推导单头维度时，永远优先相信显式写出来且大于 `0` 的 `head_dim`（部分模型用 `hidden_size_per_head`），`Qwen3Attention` 里的投影矩阵与 `q_norm`、`k_norm` 全部按 `128` 构造；只有该字段缺失或为 `0` 时，才退回 `hidden_size // num_attention_heads` 兜底。上线前如果手算误用 `64`，算出来的注意力权重与每 token KV cache 占用都会整整少一半：

```wiki-diagram
file: hf-fig-headdim-trap
```

### 混合专家（MoE）字段：显存按总参数买单，算力按激活参数买单

遇到 `"model_type": "qwen3_moe"` 时，每层原本一整块稠密前馈网络被拆成许多座独立的“专家房间”，再配一个轻量路由器负责给每个 token 指路（原理见 [MoE](moe.md)）。`Qwen3-30B-A3B` 用五个字段把这套结构交代清楚：

- `num_experts`（`128`）：每层备好的全部路由专家总数（可供路由器挑选的整个专家池）。
- `num_experts_per_tok`（`8`）：单个 token 经过这一层时，路由器实际选中并参与计算的专家个数 $k$。
- `moe_intermediate_size`（`768`）：单个路由专家内部 SwiGLU 的展开宽度。
- `decoder_sparse_step`（`1`）与 `mlp_only_layers`（`[]`）：联手决定第 $i$ 层（从 `0` 起算）做成稀疏 MoE 层还是稠密 MLP 层。只有满足下面三个条件，构造器才建 MoE 模块，否则照旧按 `intermediate_size` 建稠密 MLP：

$$i \notin \text{mlp\_only\_layers}, \quad \text{num\_experts} > 0, \quad (i + 1) \bmod \text{decoder\_sparse\_step} = 0$$

`Qwen3-30B-A3B` 的 `mlp_only_layers` 为空且 `decoder_sparse_step = 1`，因此全部 `48` 层都是 MoE 层。核算 MoE 资源开销必须把**常驻总参数**和**单步激活参数**分开统计：

- **算力看激活参数**：每个 token 单步只点亮 `8` 个专家，激活参数只有 `3.35B`，计算量比 `Qwen3-8B` 还轻。
- **显存看总参数**：引擎无法预知下一个词会挑中哪 `8` 个专家，因此加载时必须把全部 `128` 个专家（总参数 `30.53B`，BF16 纯权重 `56.87 GiB`）常驻在 NPU 显存里。即便放到标称 `64 GiB` 的 `Ascend 910B3`（进程可见仅 `60.96 GiB`，默认水位 `0.92` 对应预算 `56.08 GiB`），单卡也放不下 BF16 全量权重，更别提 `32 GiB` 卡。
- **KV 缓存看头数与层数**：因为 `Qwen3-30B-A3B` 把 `num_key_value_heads` 压到了 `4`，哪怕叠了 `48` 层，每 token 全层 BF16 KV cache 也只有 `96.0 KiB`，比 `36` 层 `8` 个 KV 头的 `Qwen3-8B`（`144.0 KiB`）反而省了三分之一。

```wiki-diagram
file: hf-fig-moe-gate-and-bars
```

### 词表与首尾共享：vocab_size、tie_word_embeddings 与权重核对

模型最前端的词嵌入查表层 `embed_tokens` 和最末端的打分输出层 `lm_head`，行数都由词表大小 `vocab_size`（记为 $V$）决定（详见 [embedding](embedding.md) 与 [lm_head](lm-head.md)）。当 `tie_word_embeddings` 为 `true` 时，首尾共用同一张 $V \times H$ 权重表，直接省下一整份输出矩阵；为 `false` 时首尾各自独立存储。

在三款 Qwen3 预设里，`Qwen3-8B` 与 `Qwen3-30B-A3B` 都是 `false`。单是首尾这两张表，在 `Qwen3-8B` 中就合占 $2 \times 151,936 \times 4,096 = 1,244,659,712$ 个参数（约 `1.24B`，BF16 下 `2.32 GiB`）。轻量级的 `Qwen3-0.6B`（`H = 1024`）则设为 `true`，省下 `155,582,464`（约 `0.16B`）参数，把总参数压到 `0.60B`（非嵌入主干 `0.44B`）。

二次微调模型常出现一种致命导出错配：`config.json` 还留着 `tie_word_embeddings: true`，权重文件里却存了一份独立训练的 `lm_head`。如果框架盲信配置强行共享，独立输出头会被静默丢弃，导致生成乱码或质量骤降。在 `v0.30.0` 基线下，引擎在加载权重前会先扫描检查点键名：只要发现存在独立 `lm_head`，就会先临时把配置改成解绑并把两份张量都载入，加载完毕后，若模型仅含单个未量化的 `lm_head` 且与同形单个未量化 `embed_tokens` 匹配，再逐元素比对——相等则重新合并省显存，不等则保持独立、绝不静默丢权重：

```wiki-diagram
file: hf-fig-tie-and-untie
```

### 上下文窗口与位置编码：max_position_embeddings、rope_theta 与 rope_scaling

`max_position_embeddings` 给出位置编码的基准长度（三款 Qwen3 预设均为 `40960`），`rope_theta` 控制 [RoPE（旋转位置编码）](rope.md) 的基准频率（`1000000`）。注意引擎在查找基准长度时，还会兼容 `n_positions`、`max_seq_len`、`seq_length` 等历史别名，并取其中最小值。

看到长上下文配置里带着 `rope_scaling`（较新 Transformers 版本统一记作 `rope_parameters`）时，千万不要随手拿基准长度再乘一遍 `factor`。引擎把位置编码缩放分成两派处理：

- **倍乘外推派（`linear`、`dynamic` 等）**：拿推导出的基准长度乘以 `factor` 作为新上限；如果配置里误把 `factor` 写成 `null`，引擎会打印警告并回落按 `1.0` 处理。
- **已扩展最终长度派（`yarn`、`su`、`longrope`、`llama3`、`deepseek_yarn`、`deepseek_llama_scaling` 以及 `gemma3`）**：引擎默认 `max_position_embeddings` 已经写的是扩展后的最终长度，**不会再乘一遍 `factor`**。遇到 `longrope` 时还有一条短上下文保护：如果你没手动传 `--max-model-len`（或传了 `-1`），引擎会默认回退到 `original_max_position_embeddings`，避免短对话精度受损。

```wiki-diagram
file: hf-fig-rope-scaling
```

### 精度与量化：torch_dtype 推断、ModelSlim 识别与昇腾 FP8 两道关

`torch_dtype`（部分模型写成 `dtype`）声明权重张量的原始存储精度，三款 Qwen3 预设均为 `"bfloat16"`（每参数 `2` 字节）。如果 `config.json` 顶层漏写了精度字段，引擎不会直接报错，而是依次翻查多模态子配置（`text_config` / `vision_config` / `encoder_config`）；仍缺失时主动读取 `.safetensors` 文件头里的张量元数据，按公共可广播类型反推真实精度；连文件头也查不到才兜底回落 `float32`。使用默认的 `--dtype auto` 启动时，若探测到 `float32`，引擎会自动把它降精度为当前平台首选半精度（昇腾 A2/A3 上默认 `bfloat16`）。

模型做过 [量化](quantization.md) 时，目录里会走出两条识别路径：

- **昇腾 ModelSlim 路径（最高优先级）**：上游未选定量化后端（`model_config.quantization` 为空）且目录里出现 `quant_model_description.json` 时，`NPUPlatform` 在权重加载前就会自动把量化后端设为 `"ascend"`（等效于加上 `--quantization ascend`）。
- **上游通用量化路径**：没有 ModelSlim 描述文件时，再看 `config.json` 里的 `quantization_config`（ModelOpt 0.29 及早期模型放在同目录的 `hf_quant_config.json`），按 `quant_method` 识别 `"compressed-tensors"` 或原生 `"fp8"`。从 `v0.32.0rc` 起，昇腾插件把后两者的识别交回上游 vLLM，自己只专注探测 `quant_model_description.json`。

碰到社区发布的原生 `"fp8"` 权重时，昇腾上有**格式与硬件两道关**必须提前看清：

1. **格式硬门禁**：昇腾原生 FP8 路径只接纳**逐块（block-wise）缩放且开启动态激活**的权重，即 `quantization_config` 必须同时包含 `weight_block_size` 与 `"activation_scheme": "dynamic"`。逐张量（per-tensor）或逐通道（per-channel）FP8 会在启动校验时直接抛 `NotImplementedError` 拦下。
2. **硬件行为分流（A2/A3 最隐蔽的显存陷阱）**：即便通过了逐块动态格式校验，在 `v0.30.0` 基线下也**只有 Ascend 950 会把块权重重定量为 `MXFP8`**，保持约 `1 B`/参。放到没有 FP8 矩阵核的 **Atlas A2 / A3（含 910B3）** 上时，`AscendFp8BlockLinearMethod` 会在加载后**静默把权重反量化回 `BF16` 跑普通矩阵乘**，显存占用直接翻倍。从 `v0.34.0` 起，无 FP8 矩阵核硬件改为启动期直接抛 `NotImplementedError` 拒绝；`Atlas 300I DUO`（`310P`）则不走该标准量化后端。因此 A2/A3 生产部署请直接选用 BF16 原版，或用 ModelSlim（`--quantization ascend`）与 `llm-compressor` 重新量化。

```wiki-diagram
file: hf-fig-dtype-and-quant
```

### 完整参数与显存核算对照：Qwen3-8B vs Qwen3-30B-A3B

汇总整体规模前，先看一眼 `Qwen3-30B-A3B` 的立体通道剖面：一个 token 从首端词嵌入进入，穿过显式 `head_dim = 128` 的 `32Q : 4KV` 注意力层后，路由器从 `128` 间常驻显存的专家机房里单步只点亮 `8` 间，最后经独立输出头打分：

```wiki-diagram
file: hf-plate-moe-cutaway
```

把前面六组字段汇总成三款预设模型的静态规格总表（按 `config.json` 张量形状严格展开、BF16 每参数 `2` 字节计，未包含前向激活、非 Torch 通信底噪与录图显存）：

| 配置与派生指标 | `Qwen3-8B` | `Qwen3-30B-A3B` | `Qwen3-0.6B`（共享词表对照） |
| --- | --- | --- | --- |
| `architectures` / `model_type` | `Qwen3ForCausalLM` / `qwen3` | `Qwen3MoeForCausalLM` / `qwen3_moe` | `Qwen3ForCausalLM` / `qwen3` |
| 层数 `num_hidden_layers` ($L$) | `36` | `48` | `28` |
| 隐藏维度 `hidden_size` ($H$) | `4096` | `2048` | `1024` |
| Q 头数 / KV 头数 / `head_dim` | `32` / `8` / `128` | `32` / `4` / `128`（非 `2048/32`） | `16` / `8` / `128` |
| MLP / MoE 维度 | 稠密 `I = 12288` | `128` 选 `8`，单专家 `I_moe = 768` | 稠密 `I = 3072` |
| `vocab_size` / `tie_word_embeddings` | `151936` / `false` | `151936` / `false` | `151936` / `true` |
| 总参数量 / 单 token 激活参数 | `8.19B` / `8.19B` | `30.53B` / `3.35B` | `0.60B` / `0.60B` |
| BF16 纯权重占用 | `15.26 GiB` | `56.87 GiB` | `1.11 GiB` |
| 每 token BF16 KV cache（全层） | `144.0 KiB` | `96.0 KiB` | `112.0 KiB` |

把 `Qwen3-8B` 与 `Qwen3-30B-A3B` 并排画成结构与显存对照，两组反差立刻浮现：注意力层里 `30B-A3B` 靠 `32 × 128 = 4096` 撑宽了查询投影，却把 KV 头压到了 `4` 个；前馈层里 `128` 个专家把静态权重推高到 `56.87 GiB`（超过 `910B3` 单卡默认预算），单步却只点亮 `8` 个，每 token 全层 KV cache 反而比 `8B` 省了三分之一：

```wiki-diagram
file: hf-qwen3-dense-vs-moe-anatomy
```

标准因果语言模型的总参数，由首端词嵌入、$L$ 层注意力与前馈、末层归一化 `model.norm` 以及独立 `lm_head` 五项相加（当 `tie_word_embeddings` 为 `false` 时 $P_{\text{lm\_head}} = H \times V$，共享时为 `0`）：

$$P_{\text{total}} = V \times H + L \times \bigl(P_{\text{attn}} + P_{\text{ffn}}\bigr) + H + P_{\text{lm\_head}}$$

标准 GQA / MHA 下，每个 token 在全部 $L$ 层新占用的 KV cache 字节数只跟 K/V 两份张量、层数 $L$、KV 头数 $n_{\text{kv}}$、单头维度 $d_h$ 和精度字节数 $\text{bytes}$（BF16 为 `2`）有关，与专家总数和词表大小无关：

$$\text{KV}_{\text{token}} = 2 \times L \times n_{\text{kv}} \times d_h \times \text{bytes}$$

把两款模型的真实数字代进去逐模块核对（`Qwen3-30B-A3B` 的 `q/o_proj` 按 `32 × 128 = 4,096` 算，显存按全部 `128` 个专家常驻计，单步计算按 `8` 个激活专家计）：

| 拆解模块与静态指标 | `Qwen3-8B`（稠密 36 层，`H = 4,096`） | `Qwen3-30B-A3B`（稀疏 MoE 48 层，`H = 2,048`） |
| --- | --- | --- |
| 首端 `embed_tokens`（$V \times H$） | `151,936 × 4,096 = 622,329,856` | `151,936 × 2,048 = 311,164,928` |
| 单层 Attention（$P_{\text{attn}}$，含层前 `input_layernorm` 与 `q_norm`/`k_norm`） | `41,947,392`（`q_dim = 4,096`，`kv_dim = 1,024`） | `18,876,672`（`q_dim = 4,096`，`kv_dim = 512`） |
| 单层前馈：全量驻留（含层后 `post_attention_layernorm`） | 稠密 MLP：`150,999,040` | 128 专家：`604,243,968` |
| 单层前馈：单步激活（含层后 `post_attention_layernorm`） | 同上：`150,999,040` | 8 专家：`38,012,928` |
| $L$ 层主体 + `model.norm` + 独立 `lm_head`（驻留） | `7,568,405,504` | `30,220,957,696` |
| $L$ 层主体 + `model.norm` + 独立 `lm_head`（单步激活） | `7,568,405,504` | `3,041,867,776` |
| 整模型总参数 | `8,190,735,360`（`≈ 8.19B`） | `30,532,122,624`（`≈ 30.53B`） |
| 单 token 激活参数 | `8,190,735,360`（`≈ 8.19B`） | `3,353,032,704`（`≈ 3.35B`） |
| BF16 纯权重静态显存（每参数 `2 B`） | `15.26 GiB`（`16,381,470,720 B`） | `56.87 GiB`（`61,064,245,248 B`） |
| 单层每 token BF16 KV cache | `4,096 B`（`2 × 8 × 128 × 2 B`） | `2,048 B`（`2 × 4 × 128 × 2 B`） |
| 全模型每 token BF16 KV cache | **`144.0 KiB`**（`36` 层） | **`96.0 KiB`**（`48` 层） |

#### 从静态目录推算到 Ascend 910B3 真机落盘：为什么静态推算只是下界？

手算完 `config.json` 后，最容易犯的一个错是拿 `56.87 GiB < 64 GiB` 就以为 `Qwen3-30B-A3B` 能在单张 `64 GiB` 昇腾卡上跑起来。对照 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)，静态目录推算与真机之间隔着三道现实差额：

1. **可用显存基数不是标称 `64 GiB`**：`Ascend 910B3` 板卡标称 `65,536 MB`，但底层驱动与运行时预留后，进程通过 `acl.rt.get_mem_info` 看到的可用总量只有 **`60.96 GiB`**。乘以 `v0.30.0` 默认显存水位 `0.92`，单卡预算线只有 `56.08 GiB`——连 `Qwen3-30B-A3B` 的 `56.87 GiB` 纯权重都塞不下，更别提给激活峰值与 KV 池留空间。
2. **真机加载权重略高于静态公式，且还有另外三块运行时占用**：在 `910B3` 真机上，`Qwen3-8B` 单卡实测加载权重 **`15.29 GiB`**，比静态 `15.26 GiB` 多出的 `0.03 GiB` 来自对齐与辅助张量。在 `u = 0.85` 下扣除激活峰值与 `0.03 GiB` 非 Torch 底噪后，实测切出 **`36.29 GiB`** KV 池（`264,192 tokens`），切完 KV 后录 ACL Graph 再从预算外吃掉 `2.59 GiB`。`Qwen3-30B-A3B` 扩到四卡 `TP=4+EP=4` 后，单卡实测权重 **`14.27 GiB`**，略高于 `56.87 ÷ 4 = 14.22 GiB`，因为路由和归一化等非切分张量会在各卡复制；此时多卡 HCCL 底噪 `non_torch` 涨到 `0.45 GiB`，`u = 0.88` 实测切出 `38.73 GiB` KV 池。继续扩到八卡 `DP=2+TP=4+EP=8` 后，单卡权重再腰斩至 **`7.52 GiB`**，完整七级显存扣减明细见 [KV cache 显存预算](kv-cache-memory-profiling.md) 与 [核心参数调优](core-cli-params.md)。
3. **非标准 GQA 架构不能硬套上面的静态公式**：遇到 **MLA** 模型（如 DeepSeek 系列），单层每 token KV 压缩为单潜向量头 `(kv_lora_rank + qk_rope_head_dim) × bytes`（全模型乘以层数 $L$），且 TP 无法切分（见 [MLA](mla.md)）；遇到混合线性注意力模型（如 KDA/Mamba），线性层按并发序列占固定递推态而非按 token 增长；多模态模型还需额外算上 `vision_config` 视觉塔权重与特征缓存；量化模型除主体权重外，还要计入分组缩放因子以及未量化层（`embed_tokens`、`lm_head` 与 `ignored_layers`）。

核准静态推算与真机边界，就能在开机前先定下第一版并行方案（完整切分与通信代价见 [张量并行 TP](tensor-parallel.md)、[数据并行 DP](data-parallel.md) 与 [专家并行 EP](expert-parallel.md)）：

| 你的静态规格与部署场景 | 推荐优先试的并行组合 | 背后的显存与通信考量 |
| --- | --- | --- |
| **单卡装得下且余量充足**（如 `910B3` 跑 `Qwen3-8B` BF16 `15.26 GiB`） | **单卡 `TP=1`**；多卡扩吞吐优先跑多副本 **`DP`**，不要盲目拉高 `TP` | 单卡零跨卡通信；`910B3` 实测 `Qwen3-8B` 拉高 `TP=1→8` 反而拖慢 `TPOT`（主要候选原因为每层跨卡 `All-Reduce` 与非连续 KV 视图整池复制，后者已在 Eager 坐实、线上 `FULL` 图重放属待测候选） |
| **单卡装不下稠密模型**（如 `910B3` 跑 `72B` 稠密权重） | 优先先上量化（ModelSlim `W8A8`），再选机内最小够装的 **`TP=2` / `TP=4`** | 按卡数均摊权重与 `KV` 头（注意 `TP > n_kv` 时 `KV` 头会在卡间复制，不再继续省 `KV`） |
| **稀疏混合专家模型**（如 `Qwen3-30B-A3B` BF16 `56.87 GiB`） | 多卡开启 **`--enable-expert-parallel`**（如 `TP=4+EP=4` 或 `DP=2+TP=4+EP=8`） | 路由专家按 `EP` 分散到各卡均摊大头权重，注意力层按 `DP × TP` 分组独立承接并发 |

不用自己按计算器，直接打开 [推理工作台](#/tools?stage=deploy&preset=qwen3-8b) 输入目标模型的 `config.json` 与并发长度，算清每张卡的权重与 KV 预算后，还能一键进入 3D 硬件装机视图查看整机显存水位。

## 按危害分级排雷：目录级暗坑与上线前 5 秒自检

除了 `config.json` 里的维度和量化陷阱，另外四份轻量文件同样藏着高频首启雷区。先看下面这张四象限排查图，把四类非 `config.json` 文件的触发链摸清：

```wiki-diagram
file: hf-fig-four-hidden-traps
```

把整个模型目录的所有常见暗坑按**线上排查成本从高到低**排成三档，上线前对照扫一遍即可：

**第一档（最危险 · 不报错的静默改变）**

- **原生分块 FP8 在 A2/A3 上静默反量化回 BF16**：在 `v0.30.0` 下，符合逐块 + 动态激活格式的原生 FP8 在 A2/A3 上不会报错，而是加载后静默还原成 BF16，权重显存瞬间翻倍（`v0.34.0` 起改为直接抛 `NotImplementedError` 拦截）。
- **绝对位置编码 pooling 模型被 `tokenizer_config.json` 的 `model_max_length` 静默截短上下文**：源码 `get_and_verify_max_len` 仅在 `runner_type == "pooling"` 且 `position_embedding_type == "absolute"`（如 BERT / BGE 等编码器模型）时传入 `tokenizer_config`，此时才会把推导上限与分词器的 `model_max_length` 取较小值；**`Qwen3` 等 RoPE 生成式模型传入的是 `tokenizer_config = None`，不会被 `tokenizer_config.json` 里的 `model_max_length` 静默截断**。若是受影响的绝对位置 pooling 模型且打包者把 `model_max_length` 误填偏小，手传超出最终推导上限的 `--max-model-len` 且无 `hf_config.model_max_length` 更高余量时仍会抛 `ValueError`，需修正 `tokenizer_config.json` 或在确认安全后设 `VLLM_ALLOW_LONG_MAX_MODEL_LEN=1` 放行。
- **`generation_config.json` 静默接管采样与追加停词**：请求里没写 `temperature`、`top_p`、`top_k`、`min_p`、`repetition_penalty` 或 `max_tokens`（对应 `max_new_tokens`）时，前端 `API Server` 默认沿用 `generation_config.json`（文件不存在时尝试从 `config.json` 构造），想切回框架中性默认须加 `--generation-config vllm`。但要注意**停词与采样是两条独立路径**：即使传了 `--generation-config vllm`，`InputProcessor` 仍会读取 `generation_config.json` 里的额外 `eos_token_id`，只要请求没设 `ignore_eos=True`，它就会和请求里的 `stop_token_ids` **取并集**（详见 [采样与解码](sampling.md)）。

**第二档（启动不拦 · 接口期报错）**

- **`chat_template` 缺失导致对话接口拒单**：前端 `Renderer` 按四级顺序找对话模板——① 命令行 `--chat-template` → ② 多模态 `AutoProcessor`（仅在未传自定义模板且未开工具调用 `tools` 时） → ③ 分词器 `AutoTokenizer`（来自 `tokenizer_config.json` 或独立 `chat_template.jinja`） → ④ vLLM 内置模型名回落。四级全空（裸预训练模型很常见）时服务照常拉起，但一收到 `/v1/chat/completions` 就会报模板解析失败。

**第三档（启动期硬拦截）**

- **`model.safetensors.index.json` 缺片立停、防重去重与 Mistral 优先路由**：在 `load_format="auto"` 下，若目录内存在 `consolidated*.safetensors`，框架会优先路由至 Mistral 加载路径（查 `consolidated.safetensors.index.json`）；常规多片模型加载前，`NPUWorker` 会把 `model.safetensors.index.json` 中 `weight_map` 登记的分片清单与磁盘文件逐一比对，断点续传少下任意一片立刻抛 `FileNotFoundError`，同时剔除混合重复项。但若索引文件本身被删掉，加载器会退回按通配符扫描磁盘文件（glob），失去缺片校验保护，切勿手滑删掉索引文件。
- **配置缺失或原生 FP8 格式不符**：目录缺少 `config.json`（或 Mistral `params.json`）直接报 `ValueError`；原生 FP8 缺少 `weight_block_size` 或 `activation_scheme != "dynamic"` 启动校验直接抛 `NotImplementedError`。

**上线前 5 秒本地自检配方（复制即跑）**

在本地模型目录下运行下面这段只读命令，几秒钟就能把核心架构字段、量化路径、上下文截断、模板、出厂采样与缺片一次查齐：

```bash
ls -lh *.json *.jinja *.safetensors 2>/dev/null

python3 -c '
import json, os

c = json.load(open("config.json"))
tc = c.get("text_config", c)
keys = [
    "architectures", "model_type", "hidden_size", "num_hidden_layers",
    "num_attention_heads", "num_key_value_heads", "head_dim",
    "intermediate_size", "num_experts", "num_experts_per_tok",
    "moe_intermediate_size", "vocab_size", "tie_word_embeddings",
    "max_position_embeddings", "rope_scaling", "rope_parameters",
    "torch_dtype", "dtype", "quantization_config",
]
print("config:", {k: tc.get(k, c.get(k)) for k in keys if k in tc or k in c})
print("modelslim_desc:", os.path.exists("quant_model_description.json"))

if os.path.exists("tokenizer_config.json"):
    t = json.load(open("tokenizer_config.json"))
    has_tpl = bool(t.get("chat_template")) or os.path.exists("chat_template.jinja")
    print("tokenizer model_max_length:", t.get("model_max_length"), "has_chat_template:", has_tpl)
if os.path.exists("generation_config.json"):
    print("generation_config:", json.load(open("generation_config.json")))
if os.path.exists("model.safetensors.index.json"):
    wm = json.load(open("model.safetensors.index.json"))["weight_map"]
    shards = sorted(set(wm.values()))
    missing = [s for s in shards if not os.path.exists(s)]
    print("index shards:", len(shards), "missing:", missing)
'
```

- **核对要点**：重点盯四处——① `head_dim` 是否显式大于 `hidden_size // num_attention_heads`；② A2/A3 上是否误拿了 `"quant_method": "fp8"`（或有 `quant_model_description.json` 会自动走 `ascend`）；③ `tokenizer model_max_length` 是否小于 `max_position_embeddings` 且 `has_chat_template` 为 `True`；④ `missing` 必须为空列表 `[]`。核对无误后，下一站进入[昇腾新模型上线](ascend-model-onboarding.md)与[环境与启动](ascend-env-and-serve.md)拉起服务。

## 目录字段与首启常见报错核对

| 上线前检查项 | 常见踩坑症状 | 根因与成立边界 | 首选修复动作 |
| --- | --- | --- | --- |
| `head_dim` 显式字段 | `Qwen3-30B-A3B` 预算看似充裕，上机却莫名 OOM | `H = 2048`、`n_q = 32` 但显式 `head_dim = 128`，按 `H / n_q = 64` 估算会把注意力权重与 KV cache 算少一半 | 先读显式 `head_dim > 0`，再带入 [推理工作台](#/tools?stage=deploy&preset=qwen3-30b-a3b&tp=4&ep=1) 对照 `910B3` 可见 `60.96 GiB` 复核 |
| 原生 `FP8` 量化目录 | 启动抛 `NotImplementedError`，或在 A2/A3 上权重显存翻倍 | 缺 `weight_block_size` 或非 `dynamic` 激活直接拒载；合法分块 FP8 在 `v0.30.0` 下仅 `950` 转 `MXFP8`，A2/A3 会静默反量化回 `BF16`（`v0.34.0+` 改为直接拒载） | A2/A3 改用 BF16 原版，或用 ModelSlim（`--quantization ascend`）/ `llm-compressor` 重新量化 |
| `tokenizer_config.json` | 绝对位置编码 pooling 模型（如 BERT/BGE）上限被截短，手传超出最终推导上限的 `--max-model-len` 且无 `hf_config.model_max_length` 更高余量时仍报错 | 仅 `runner_type == "pooling"` 且 `position_embedding_type == "absolute"` 时与 `tokenizer_config.json["model_max_length"]` 取小值（`Qwen3` 等 RoPE 生成模型不截断）；超限抛 `ValueError` | 核对并修正对应模型 `tokenizer_config.json` 的 `model_max_length`，或确认安全后配 `VLLM_ALLOW_LONG_MAX_MODEL_LEN=1` |
| `generation_config.json` | 不传采样参数时回复发散，或加了 `--generation-config vllm` 仍提前停 | 默认沿用出厂采样参数（`--generation-config vllm` 仅重置采样默认）；额外 `eos_token_id` 仍会与请求 `stop_token_ids` 取并集 | 统一默认采样加 `--generation-config vllm`；跳过额外停词须在请求传 `ignore_eos=True` |
| `tie_word_embeddings` 错配 | 旧版微调模型生成乱码或质量骤降 | 配置写 `true` 但权重含独立 `lm_head`；`v0.30.0+` 已加加载前探测解绑保护，旧版会静默丢弃 | 保持 `v0.30.0+` 主基线，上线前用目录自检脚本核对字段与权重键名 |
| `index.json` 与对话模板 | 断点续传缺片报 `FileNotFoundError`，或聊天接口报模板失败 | `weight_map` 校验分片并去重合并文件；四级 `chat_template` 回落全空时启动不拦、请求时报错 | 补全缺失分片且勿删 `index.json`；裸预训练模型手动传 `--chat-template` |

## 对照源码

本页默认主基线为 `v0.30.0`（`vllm@ced6857a` + `vllm-ascend@c09d3e20`），跨 `v0.32.0rc`、`v0.34.0` 与 `main` 的四版本演进差异由文末版本切片补充：

- **模型支持清单与配置读取入口**：上游支持模型文档说明架构注册约定[S1]，昇腾支持矩阵文档汇总硬件与精度约束[S2]；`get_config` 识别 `config.json` / `params.json` / `hf_quant_config.json` 并按 `model_type` 查 `MODEL_MAPPING_NAMES` 补齐 `architectures`[C4]；缺 `dtype` 时依次检查子配置并由 `get_torch_dtype` 扫描 `.safetensors` 文件头按 `common_broadcastable_dtype` 反推[C3]；`get_hf_text_config` 剥壳多模态 `text_config`，`try_get_generation_config` 读取出厂采样与额外停词[C5]。
- **维度优先级、解绑保护、精度与上下文上限**：`ModelArchConfigConvertorBase.get_head_size` 优先采用显式 `head_dim > 0`（避免 `Qwen3-30B-A3B` 算错两倍）[C6]；`maybe_untie_word_embeddings` 在检查点含独立 `lm_head` 时先解绑加载，加载后对单个未量化 `lm_head` 与同形单个未量化 `embed_tokens` 按值核验[C7][C21]；`_resolve_auto_dtype` 与 `_get_and_verify_dtype` 处理自动降精度[C9]；`get_and_verify_max_len` 仅在 `runner_type == "pooling"` 且 `position_embedding_type == "absolute"` 时传入 `tokenizer_config`[C20]，`_get_and_verify_max_len` 随之与 `model_max_length` 取小值、区分 `rope_scaling` / `rope_parameters` 缩放家族，并在无 `hf_config.model_max_length` 余量且未设 `VLLM_ALLOW_LONG_MAX_MODEL_LEN=1` 时抛 `ValueError`[C10]。
- **出厂采样覆写与额外停词并集**：`ModelConfig.try_get_generation_config` 在 `generation_config` 为 `"auto"` 或 `"vllm"` 时均会读取目录中的 `generation_config.json`，而 `get_diff_sampling_param` 仅在非 `"vllm"` 时应用 `temperature`、`top_p`、`top_k`、`min_p`、`repetition_penalty`、`max_new_tokens` 的默认覆写[C8]；`SamplingParams.update_from_generation_config` 则持续将读取到的额外 `eos_token_id` 在 `not ignore_eos` 时与请求 `stop_token_ids` 取并集[C11]。
- **Qwen3 模型层、分片索引与对话模板**：`Qwen3Attention` 依 `head_dim` 构造 Q/K/V 投影与归一化[C14]；`Qwen3MoeDecoderLayer` 依 `mlp_only_layers` 与 `decoder_sparse_step` 决定 MoE 或稠密 MLP[C15]；`DefaultModelLoader` 驱动权重加载[C18]，`filter_duplicate_safetensors_files` 校验 `model.safetensors.index.json` 缺片与混合文件去重[C12]；`resolve_chat_template` 按四级顺序解析对话模板[C13]。
- **昇腾原生 FP8 门禁、自动量化探测与硬件分流**：`maybe_auto_detect_quantization` / `detect_quantization_method` 在加载前按 `quant_model_description.json` 自动识别昇腾量化后端[C19]；`AscendFp8Config._verify_block_quantization` 强制校验 `weight_block_size` 与 `activation_scheme == "dynamic"`，否则抛 `NotImplementedError`[C16]；`AscendFp8BlockLinearMethod` 在 `v0.30.0` 下仅 `Ascend 950` 重定量为 `MXFP8`，在 A2/A3 上反量化回模型浮点精度跑普通 GEMM[C17]。
- **算账推导与成立边界**：`Qwen3-8B`（`8.19B` 参数 / `15.26 GiB` BF16 权重 / `144.0 KiB` 每 token KV）[D]、`Qwen3-30B-A3B`（`30.53B` 总参 / `3.35B` 激活 / `56.87 GiB` BF16 权重 / `96.0 KiB` 每 token KV）[D] 与 `Qwen3-0.6B`（`0.60B` 参数 / 共享词表节省 `155,582,464` 参数）[D] 均按 `config.json` 张量形状静态展开；字节账目基于 BF16 每参数 2 字节且不含运行时激活、算子工作区与框架预留的静态假设[A]；`910B3` 可见 `60.96 GiB` 及单卡/多卡真机权重与 KV 实测数据均采自[Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)，缺失分片或非逐块 FP8 均在进入前向计算前被校验拦截[I]。
