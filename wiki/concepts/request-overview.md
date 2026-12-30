---
id: request-overview
legacyAnchors:
  全景鸟瞰一句文字从进门到上屏在整套推理系统里穿过哪三层: 全景鸟瞰一句文字从进门到上屏怎样在推理系统里跑完顺时针闭环
  接下来怎么读按目录分组从单卡积木走到双机实战: 接下来怎么读按四幕主线从单层积木走到生产全案
  怎么开: 单卡起步验证与计数核对要点
  控制参数与单卡起步配方: 单卡起步验证与计数核对要点
  生产边界与防坑速查表: 单卡起步验证与计数核对要点
  常见误解: 第-4-件事判断继续或停止还原文本下一轮只算新位置
title: 穿过模型全景：一句文字怎样在模型内部算完两轮、选出下一个词
type: concept
origin: direct
summary: >-
  不引入多机并行与混合模型术语，用一个 6 词教学小词表从头到尾跟完一条请求「我喜欢 → 猫。」的两轮（Prefill 与 Decode）、四件事，以及「Host CPU — HBM 显存 — AI Core」三块硬件地盘的配合。
aliases:
  - 一次请求全景鸟瞰：从输入文字到逐词生成
  - 一次请求全景鸟瞰
  - 请求鸟瞰
  - 推理全流程鸟瞰
  - request overview
  - 两轮四件事
chapters:
  - '01'
order: 5
sources:
  - 'vllm@62d4bc3c:docs/models/supported_models.md#L1-L60'
  - 'vllm@62d4bc3c:vllm/renderers/hf.py#L850-L943'
  - 'vllm@62d4bc3c:vllm/tokenizers/hf.py#L116-L151'
  - 'vllm@62d4bc3c:vllm/v1/engine/input_processor.py#L552-L642'
  - 'vllm@62d4bc3c:vllm/v1/engine/detokenizer.py#L97-L145'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L713-L743'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L716-L728'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/utils.py#L98-L140'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/vocab_parallel_embedding.py#L527-L590'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/logits_processor.py#L58-L120'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/attention/attention.py#L515-L613'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/layernorm.py#L39-L110'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/activation.py#L116-L158'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/sampler.py#L223-L357'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1141-L1236'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1703-L1756'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L578-L661'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/sampler.py#L187-L221'
  - 'vllm@62d4bc3c:vllm/renderers/base.py#L453-L490'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1300-L1333'
verified: [releases/v0.34.0, main]
evidence: C
relations: []
contradicts: []
updated: "2026-12-30"
---

## 全景鸟瞰：一句文字从进门到上屏，怎样在推理系统里跑完顺时针闭环

向推理服务发出一句提示词 `"我喜欢"` 并限制最多生成 `2` 个词（`max_tokens = 2`），大模型不会一口气吐出整句 `"猫。"`，而是由宿主机 **Host CPU** 与 **昇腾 NPU（AI Core + 片旁 HBM）** 配合跑完**两轮顺时针闭环**——每轮只选出 `1` 个新词（下图先借用下节教学词表中的四个词号：`0`「我」、`2`「喜欢」、`3`「猫」、`5`「。」）：

```wiki-diagram
file: request-overview-fig-runtime-loop
```

顺着图中的 `01 → 06` 轨道与右侧两帧显存快照，整套推理系统的三块协同分工一眼就能对上号：

| 协同区域与轨道站点 | 图中数据流转与部件职责 | 延伸阅读 |
| --- | --- | --- |
| **Host CPU · 接入、按步排班与判停回路**（轨道 `01 → 02 → 03` 与 `05 → 02 / 06`，图鉴第二幕，上游 `vLLM` 主控 + `vllm-ascend` 适配） | 请求进入 `01 API Server`（前端接入进程）套对话模板并切出词号芯片 `[0 \| 我]` `[2 \| 喜欢]`；调度中枢 `02 EngineCore` 按步核对预算、与多路并发请求连续批处理拼车，向分页 **KV 块池**（存历史键值的显存页，常规模型在昇腾默认 `128` token/块）动态分配槽位并登记 `block_table`，再由 `vllm-ascend` 主机侧 `03 NPU Worker` 进程组装输入槽位并下发算子或图回放。每轮采样词号回传 `05 判停与状态更新`（核对 `EOS` 与 `max_tokens`）：首轮选出 `[3 \| 猫]` 时 `1 < 2` 未达上限，**一路向左经 `06 流式反分词 · UTF-8` 增量推屏（计入首词延迟 `TTFT`），一路沿竖直回流轨送回 `02` 充当下一步唯一输入**；次轮选出 `[5 \| 。]` 触达 `2 = 2` 上限，当场停止、释放块引用并推屏（计入词间耗时 `TPOT`） | [敲下回车之后](request-journey.md) · [PagedAttention](paged-attention.md) |
| **昇腾 NPU · AI Core 同一套模型的两轮形状切换**（站点 `04`，图鉴第一幕，**本页焦点**） | 两轮共用同一份嵌入表 `E`、多层 `Transformer × L` 主干（如 `Qwen3-8B` 为 `36` 层稠密结构、`Qwen3-30B-A3B` 为 `48` 层多专家稀疏结构）与顶层输出头 `W_head`（`lm_head`），**不拆两套独立管线，也没有从 Prefill 直跳 Decode 的内部捷径**：首轮 **Prefill（预填充）** 并行送入 `[0, 2]` 查表得两行激活矩阵 `[2×d]`（多行并行，长输入常受算力限制）；次轮 **Decode（逐词解码）** 经排班闭环只送新词 `[3]` 得单行向量 `[1×d]`（每步仍需搬权重与旧 KV，小批量常受带宽限制）；每轮穿过层栈后均只取末行经 `lm_head` 打分采样 | 本页紧接 6 词迷你模型逐轮拆解 |
| **片旁 HBM · 常驻权重、KV 双快照与底栏扩展路标**（右侧显存列与底栏，图鉴第三、四幕） | 片旁高带宽显存 **HBM** 同时存放只读常驻权重（`E`、各层 `W`、`W_head`）与同一分页 KV 块池。对照右侧同一分页块的两帧快照：首轮写入位置 `0`（「我」）与 `1`（「喜欢」）；次轮读取旧位置 `0, 1` 并追写位置 `2`（「猫」）；次轮选出的「。」因触达上限不再回送模型，**第 4 格（位置 `3`）始终留空——全文 `4` 个 token，KV 只写 `2 + 1 = 3` 个位置**。遇到图底两类系统瓶颈（下发开销与长输入阶段干扰，或显存容量不足与多卡同步）时，再按底栏路标启用 `ACLGraph`、分块预填充 / PD 分离、低比特量化与张量/专家并行（`TP · EP`，经 `HCCL` 通信） | [vllm-ascend 如何接入 vLLM](vllm-ascend-overview.md) · [读懂 HF 模型目录](hf-model-anatomy.md) |

看清整条顺时针运行闭环后，下面先把并发拼车、量化与多卡扩展暂放一旁，把镜头推到最核心的站点 `04`——用一个能一眼算到头的 6 词迷你模型，亲手跟完这条请求在模型内部两轮各自的**四步循环**。

## 一条请求进出模型，总共走哪两轮、四件事

真实模型常有十余万词表和数千维向量（本站默认以 `vllm-ascend` `v0.34.0` 为主基线）。为了在第一站把站点 `04` 内部的数值流转看透，本页与后续[嵌入](embedding.md)、[输出头 lm_head](lm-head.md)、[采样](sampling.md)共用一套缩到最小的**教学示意设定**（真实分词器按统计子词切分而非固定一字一词，三维联动演示可随时打开 [模型探索 3D 场景](#/model?view=play)）：

- **教学小词表（共 `6` 个词）**：`0` 号「我」、`1` 号「你」、`2` 号「喜欢」、`3` 号「猫」、`4` 号「看」、`5` 号「。」（本例中 `5` 号「。」只是普通句号词；真实词表还会单独设专门的结束控制符 `eos_token_id`）。
- **教学张量规格**：每个词查表后对应 `1` 排 `4` 个浮点数（隐藏宽 `4`），模型简化为 `1` 层；行内小数如何乘加留给后续单块积木页手算，本页只追踪编号、张量行数与词表分数的变化。
- **教学请求设置**：输入提示词 `"我喜欢"`，采用**贪心采样**（`temperature = 0`，固定挑最高分），限制最多生成 `2` 个词（`max_tokens = 2`）。

在这套设定下，`"我喜欢"` 进门、`"猫。"` 出门，总共只跑**两轮前向计算**，每轮内部按顺序完成**四件事**：

| 轮次与阶段 | 本轮输入编号与查表后的张量形状 | 本轮读写 `KV cache` 的位置 | 本轮选出的新词与后续动作 |
| --- | --- | --- | --- |
| **第 1 轮（Prefill，预填充）** | 编号 `[0, 2]`（`"我喜欢"`）→ 查表得 `[2, 4]` | 写入位置 `0、1` 共 `2` 个位置 | 切末行 `h₁` 打分，选出 **`3` 号「猫」** → 尚未达上限，进入第 2 轮 |
| **第 2 轮（Decode，逐词生成）** | 编号 `[3]`（`"猫"`）→ 查表得 `[1, 4]` | 复用位置 `0、1`，追加位置 `2`（共 `3` 格） | 选出 **`5` 号「。」** → 已生成 `2 == max_tokens`，当场停机 |

```wiki-diagram
file: request-plate-two-rounds
```

「猫」（`3` 号）在第 1 轮（Prefill，预填充）末尾就已经由提示词最后一个位置（位置 `1`「喜欢」）打分选出来了，不用等第 1 步 Decode。到了第 2 轮（Decode，逐词生成），送进模型的是刚选出的「猫」（位置 `2`），它直接读取第 1 轮留在 `KV cache` 里的前文历史，选出第 2 个输出词「。」（`5` 号），触达 `max_tokens = 2` 停机。现在数一数，完整文本 `"我喜欢猫。"` 有 `4` 个位置，为什么写进 `KV cache` 的只有 `3` 个位置？

## 第 1 件事：把文字切成编号，再按编号查出向量

芯片里的矩阵乘法只认数值张量（常见如 BF16 浮点，量化路径亦可用低比特整数加缩放因子），不认汉字；为什么不直接拿词表编号 `0, 2, 3` 去乘权重？因为编号只是词表目录里的行号：`2` 号「喜欢」不是 `1` 号「你」的两倍，`0` 号「我」乘任何数更会归零。因此模型为词表每一项各配一排可训练的数值向量——`6` 个词合起来就是一张 `6` 行、`4` 列的嵌入表 `E`（数值查表算例见 [token](token.md) 与 [embedding](embedding.md)）：

```wiki-diagram
file: request-fig-tokenizer-embed
```

第 1 轮收到 `"我喜欢"` 时，分词器（tokenizer）先切成位置 `0`「我」（`0` 号）和位置 `1`「喜欢」（`2` 号），得到 `[0, 2]`；随后不做任何乘加，只按行号从 `E` 抽出第 `0` 行 `x₀` 与第 `2` 行 `x₁`，拼成 `[2, 4]` 初始张量送进第 1 层。

## 第 2 件事：逐层根据前文加工表示，并把 K、V 留作历史

刚查出来的 `x₁` 只代表孤立的“喜欢”，还不知道是谁喜欢。接下来 `[2, 4]` 张量穿过模型各层，靠两个子步融入上下文（手算细节见 [attention-qkv](attention-qkv.md) 与 [mlp-residual-norm](mlp-residual-norm.md)）：

```wiki-diagram
file: request-fig-causal-kv-mlp
```

1. **Attention（读取前文，并把 `K, V` 存入 `KV cache`）**：每个位置先投影出**查询 `q`**（想找什么前文）、**键 `k`**（供别人匹配的标签）和**值 `v`**（携带的内容）。受因果掩码约束，每个位置只能看自己和前面的位置：位置 `0`「我」只看位置 `0`；位置 `1`「喜欢」拿 `q₁` 与 `k₀, k₁` 算相关权重，把 `v₀, v₁` 汇总起来。**同时，本层算出的 `k₀, k₁` 与 `v₀, v₁` 当场存入该层的 `KV cache`（键值缓存）**，供后续轮次直接复用（详见 [prefill](prefill.md) 与 [kv-cache](kv-cache.md)）。
2. **归一化、MLP 与残差相加**：注意力输出先加回原输入（残差连接），再经归一化拉稳数值尺度、送入前馈网络（MLP，逐位置独立做非线性变换）并再次加回主干；各层算完后，再做一次最终归一化，得到交给输出头的两行隐藏向量 `h₀、h₁`，形状为 `[2, 4]`——此时末行 `h₁` 已融合整句 `"我喜欢"`。

## 第 3 件事：用最后一行给词表打分，选出第一个输出编号

第 1 轮要预测「我喜欢」后面接什么，所以只取读完这两个词的末行 `h₁`（形状 `[1, 4]`），送进输出头 `lm_head` 给词表打分。位置 `0` 的 K、V 在本层注意力计算时就已供位置 `1` 读取，在多层模型里还得继续算完位置 `0` 的本层输出，供下一层生成新的 K、V，而本例只有一层，随整批算出的最终 `h₀` 不参与这次打分。

拿 `h₁` 乘输出头权重 `W_head`（形状 `[4, 6]`，对应词表 `6` 个词，见 [lm_head](lm-head.md)），得出词表分数 `logits₁ = [-0.4, -0.5, 0.2, 2.1, 0.8, 1.0]`：

```wiki-diagram
file: request-overview-lookup-and-score
```

采样器（sampler）拿到这 `6` 个分数后有两类选法（详见 [sampling](sampling.md)）：

- **贪心选法（greedy，`temperature = 0`）**：直接选最高分（或设 `top_k = 1`）。本例 `3` 号「猫」得分 `2.1` 最高，唯一当选。
- **随机概率抽签（`temperature > 0`）**：先把分数除以温度 `T` 再经 `softmax` 化为概率（`T = 1` 时 `3` 号「猫」约 `52.3%`、`5` 号「。」约 `17.4%`、`4` 号「看」约 `14.3%`），配合 `top-k / top-p` 按概率抽取——这也是同一句提示词发两次能写出不同回答的原因。

## 第 4 件事：判断继续或停止、还原文本，下一轮只算新位置

第 1 轮末尾选出 `3` 号后，调度器依次核对两条停止规则：① **是否命中停止符**（`eos_token_id` 或 `stop_token_ids`）；② **是否达到长度上限**（`max_tokens` 或 `max_model_len`）。当前已生成 `1 < 2` 个词且非停止符，请求继续，反分词器（detokenizer）同步把 `3` 号还原为 `"猫"`[^detok-stop]：

[^detok-stop]: **多字节拼字与停止符隐藏**：真实分词器中生僻字或 emoji 可能拆成多个字节 token，反分词器需攒够完整 UTF-8 字符再输出；若因命中 `eos_token_id` 或 `stop_token_ids` 停止且保持默认 `include_stop_str_in_output=False`，屏幕不会打印该停止符，但内部 `token_ids` 与 `usage.completion_tokens` 仍计入这 `1` 个编号（见 [token](token.md#生成的编号怎样变回文字)）。

```wiki-diagram
file: request-fig-sampling-and-stop
```

进入**第 2 轮（Decode 第 1 步）**：虽然当前序列已变成 `"我喜欢猫"` 共 `3` 个词，但前面位置的 `k₀, v₀, k₁, v₁` 绝不会因后面多了新词而改变，无需把 `3` 个词重新送进模型。第 2 轮**只送入新词 `3` 号「猫」这 `1` 行**（查 `E[3]` 得 `[1, 4]`），读出旧 `k₀, v₀, k₁, v₁` 并追加 `k₂, v₂`（缓存增至 `3` 个位置），再用 `W_head` 打分：

| 轮次与参与打分的末行向量 | `0`「我」 | `1`「你」 | `2`「喜欢」 | `3`「猫」 | `4`「看」 | `5`「。」 | 贪心选词与停止判定（`temperature = 0, max_tokens = 2`） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **第 1 轮（Prefill）** 输入 `[0, 2]`（2 行），只取末行 `h₁` `[1, 4]` | `-0.4` | `-0.5` | `0.2` | **`2.1` ★** | `0.8` | `1.0` | 选出 **`3` 号「猫」**；已生成 `1 < 2` 词且非停止符 → 进入第 2 轮 |
| **第 2 轮（Decode）** 只送 `[3]`（1 行），单行输出 `h₂` `[1, 4]` | `-0.8` | `-1.3` | `0.0` | `1.0` | `-0.4` | **`1.6` ★** | 选出 **`5` 号「。」**；已生成 `2 == max_tokens` → 停机并返回 `"猫。"` |

留意终态的一个精确细节：`5` 号「。」在第 2 轮末尾刚被采样出来就触达 `max_tokens = 2` 停机，不再进入第 3 轮前向。因此完整文本 `"我喜欢猫。"` 虽有 `4` 个词，真正写进 `KV cache` 的只有位置 `0, 1, 2` **共 `3` 个位置**（通式为 `prompt_len + completion_tokens - 1`；若设 `max_tokens = 1`，整条请求更是只跑 `1` 轮 Prefill、`0` 轮 Decode，见 [kv-cache](kv-cache.md#已生成的-token为何还可能没有自己的缓存)）。

## 这四件事在硬件上怎么分地盘：Host CPU — HBM 显存 — AI Core

放到一台真实的昇腾服务器上，“两轮四件事”由主机 **Host CPU**、NPU 卡上的 **[HBM 显存](device-memory.md)** 与计算核心 **[AI Core](ai-core.md)** 三块地盘接力完成：

```wiki-diagram
file: request-overview-plate-terrains
```

再对照下面的 2D 数据流图，把三块地盘的指令交接与两阶段瓶颈反转对上号：

```wiki-diagram
file: request-overview-three-terrains
```

| 硬件地盘 | 角色分工 | 承接“两轮四件事”中的哪些工作 | 为什么会成为性能瓶颈 |
| --- | --- | --- | --- |
| **Host CPU** | 接单调度与收发 | 第 1 件事的模板渲染、分词与长度/词表校验；每步开算前排班选位置；第 4 件事的 `check_stop` 判停与反分词 | 不做大矩阵乘；并发高或主机拼装输入慢时，会让 NPU 空等下一批算子下发（见 [Host CPU 下发空泡](ascend-runtime-and-tuning.md#为什么推理时延常卡在-host-cpu-下发空泡而非-ai-core-计算)） |
| **HBM 显存** | 片旁高速仓库 | 常驻存放嵌入表 `E`、各层权重与输出头 `W_head`；第 2 件事按层追加并读取 `KV cache` | 容量决定并发上限；Decode 每步只算 `1` 个新词却要搬运整套层权重与全部历史 KV，极易受限于 HBM 带宽 |
| **AI Core** | 矩阵与向量车间 | 执行第 2 件事的注意力打分、Softmax、MLP 矩阵乘与第 3 件事的 `lm_head` 打分采样 | Prefill 并排算整段提示词，乘加单元易吃满（**算力受限**）；Decode 每步仅算 `1` 行，常在等 HBM 送数（**带宽受限**） |

## 从 6 词玩具拉到真实标尺：Qwen3-8B 与 Qwen3-30B-A3B 七站张量对照

把 `6` 词 / `4` 维 / `1` 层教学模型放大到 `v0.34.0` 主基线的两款真实标尺模型 **`Qwen3-8B`**（稠密 GQA）与 **`Qwen3-30B-A3B`**（稀疏 MoE），整座模型首尾各走一次分词嵌入与末行打分采样，并把中间的**站 ③–⑤（归一化 + 注意力 + 前馈网络）**沿主干重复执行 `36` 或 `48` 层；两款标尺的核心结构差异落在站 5 的前馈网络（稠密 SwiGLU ↔ 路由 `128` 选 `8` 专家，权重与显存推导见 [读懂 HF 模型目录](hf-model-anatomy.md)）：

```wiki-diagram
file: request-overview-fig-transformer-blueprint
```

| 穿过模型站点（设本步前向位置行数为 $M$） | `Qwen3-8B`（Dense GQA，共 `36` 层） | `Qwen3-30B-A3B`（Sparse MoE，共 `48` 层） | 对应主线深读页 |
| --- | --- | --- | --- |
| **① 分词与校验 / ② Embedding** | `V = 151,936` → 查表输出 **`[M, 4096]`**（不共享输出头） | `V = 151,936` → 查表输出 **`[M, 2048]`**（不共享输出头） | [token](token.md) · [embedding](embedding.md) |
| **③ RMSNorm + QKV + RoPE** | `Q: [M, 32×128]`，`K/V: [M, 8×128]` | `Q: [M, 32×128]`，`K/V: [M, 4×128]`（显式 `head_dim = 128`，非 `2048/32`） | [矩阵乘](matmul-and-weights.md) · [RoPE](rope.md) |
| **④ GQA 注意力 + KV Cache + O 投影** | 每词全层 BF16 KV **`144.0 KiB`**；`O_proj` 回到 `[M, 4096]` + 残差 | 每词全层 BF16 KV **`96.0 KiB`**；`O_proj` 回到 `[M, 2048]` + 残差 | [attention-qkv](attention-qkv.md) · [GQA](gqa.md) · [kv-cache](kv-cache.md) |
| **⑤ Post-RMSNorm + 前馈网络 + 残差** | **Dense SwiGLU**：`4096 → 12288 → 4096`，单词全量激活 `8.19B` | **Sparse MoE**：Router `128` 选 `8`，单专家 `2048 → 768 → 2048`（总参 `30.53B`，单词激活 `3.35B`） | [MLP 与归一化](mlp-residual-norm.md) · [MoE](moe.md) · [专家并行](expert-parallel.md) |
| **⑥ Final Norm + `lm_head` / ⑦ 采样判停** | 仅取末行 `[1, 4096]` → `logits [1, 151936]` → 采样选号与判停 | 仅取末行 `[1, 2048]` → `logits [1, 151936]` → 采样选号与判停 | [lm_head](lm-head.md) · [sampling](sampling.md) |

在 `Ascend 910B3`（`releases/v0.34.0`、`CANN 9.3.0`、`u = 0.85`）单卡实测中，`Qwen3-8B` 实测权重占 `15.29 GiB`、可用 KV 池 `35.24 GiB`（见 [Ascend 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)；单层逐站耗时分布暂无本站 `910B3` 实测）。

## 接下来怎么读：按四幕主线从单层积木走到生产全案

按全站图鉴目录的四幕分类（适合随机查阅或按主题深读；若沿「跟着一条请求走通推理系统」八幕 40 篇导读线顺序学习，下一站直接进入 [token](token.md)），可从单个 token 查阅到并发调度、多卡昇腾集群与线上排障：

| 阅读阶段 | 对应分幕与核心主线页 | 这一步解决的核心问题 |
| --- | --- | --- |
| **1. 第一幕 · 穿过模型** | [token](token.md) → [embedding](embedding.md) → [矩阵乘](matmul-and-weights.md) → [attention-qkv](attention-qkv.md) → [RoPE](rope.md) → [GQA](gqa.md) → [MLP 与归一化](mlp-residual-norm.md) → [层与隐藏表示](layers-and-hidden.md) → [lm_head](lm-head.md) → [sampling](sampling.md)（配 [模型探索 3D](#/model?view=play&step=1)） | 真实子词怎样切分？单层 Attention、GQA、MLP 和 `lm_head` 具体怎样算、各占多少显存？ |
| **2. 第二幕 · 穿过推理系统** | [敲下回车之后](request-journey.md) → [Prefill 与 Decode](prefill.md) → [kv-cache](kv-cache.md) → [PagedAttention](paged-attention.md) → [Block Table](block-table.md) → [Continuous Batching](continuous-batching.md) → [流式输出](streaming-output.md) | 多用户并发到达后，KV 块怎样分页借还、三进程与 NPU 编译图如何协同吐字？ |
| **3. 第三幕 · 突破单卡极限** | [Roofline 与指标](roofline-and-metrics.md) → [AI Core](ai-core.md) → [量化](quantization.md) → [张量并行](tensor-parallel.md) → [专家并行](expert-parallel.md) → [PD 分离](pd-disaggregation.md) | 单卡装不下或算得慢时，怎样借低比特量化、多卡并行与分级卸载突破硬件上限？ |
| **4. 第四幕与独立全案馆** | 上线与排障：[读懂 HF 模型目录](hf-model-anatomy.md) → [昇腾新模型上线](ascend-model-onboarding.md) → [环境与启动](ascend-env-and-serve.md)；异构全案：[GLM-5.3-Flash 双机部署](glm-5-3-flash-two-node.md) → [一条请求走完七站](one-request.md#一条请求要走过七站) | 下载权重前如何从 `config.json` 核算显存预算、拉起 `vllm serve`，并在双机异构全案中核对每站通信（主基线与历史双机全案两套标尺各自独立，互不混套）？ |

## 单卡起步验证与计数核对要点

这套“切词查表 → 逐层读写 `KV cache` → 末行打分采样 → 判停与反分词”是 vLLM V1 引擎的默认主循环，无需额外开关；请求侧最常用的三组参数是 `max_tokens`（最多生成词数）、`temperature / top_k / top_p`（贪心或概率抽样）与 `stop / stop_token_ids / ignore_eos`（判停条件）。在单卡昇腾环境拉起 `Qwen3-8B` 并发一条贪心请求即可当场验证：

```bash
export VLLM_USE_MODELSCOPE=True
vllm serve Qwen/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --max-model-len 8192
```

```bash
curl -s http://127.0.0.1:8000/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"Qwen/Qwen3-8B","messages":[{"role":"user","content":"我喜欢"}],"temperature":0,"max_tokens":16}'
```

核对返回结果与线上异常时，注意三条主机与时延边界：

- **入口校验全在 Host CPU 完成**：`/v1/chat/completions` 计入系统提示、历史对话与模板控制符后的总 `prompt_len` 若达到或超过 `max_model_len`、裸基座目录缺失模板（抛 `ChatTemplateResolutionError`）、或输入含 `< 0` 及大于 `max(tokenizer.max_token_id, model_vocab_size - 1)` 的越界 ID（`BaseRenderer.validate_token_ids` 报 `Token id … is out of vocabulary`），均在进入 NPU 前由主机直接拒收。词表行数从 1 起计，编号却从 0 开始，所以 HF 分词器用 `vocab_size - 1` 与实际最大编号取较大值。没有分词器时只用模型末行作上界。
- **肉眼字数与 `usage.completion_tokens` 核对**：因结束符默认隐藏，屏幕可见字符可能比 `usage.completion_tokens` 少 `1` 项，计费与长度核对以 `usage` 和内部编号为准。
- **首字慢与吐字慢分头查**：服务端首字时延 `TTFT`（与含网络和首可见字符的客户端 `TTFB`［首字节时延］/`TTFC`［首可见字符时延］分层见[敲下回车之后](request-journey.md)）偏慢优先查长提示词计算与排队；词间时延 `ITL` 或单输出词均摊耗时 `TPOT` 偏慢优先查 HBM 带宽、并发拼批与历史 KV 长度。

## 对照源码

### 源码位置

- **支持模型架构与真实标尺配置**：vLLM 自回归生成模型支持说明见官方文档[S1]；`Qwen3-8B` 与 `Qwen3-30B-A3B` 的层数、隐藏维、显式 `head_dim = 128`、路由专家数与词表规模取自官方 `config.json`[S18][S19]。
- **模板、校验与查表**。`safe_apply_chat_template` 渲染对话。`InputProcessor` 检查长度，再将编号交给 `BaseRenderer.validate_token_ids` 校验。模型用 `VocabParallelEmbedding.forward` 取出初始向量。[C2][C4][C21][C9]
- **逐层前向**。`EngineCore.step` 调用 `Scheduler.schedule`，调度器按 `num_computed_tokens` 跟踪进度。每层注意力读写 KV，`RMSNorm` 和 `SiluAndMul` 分别承担归一化与门控激活。[C6][C7][C11]
- **末行打分与采样**。昇腾在 `NPUModelRunner` 准备输入时构造 `logits_indices`。普通生成由上游 `GPUModelRunner.sample` 选行，交给 `compute_sample_logits` 打分，随后调用 `Sampler`。分块预填充还未读完提示词时，`get_num_sampled_and_rejected` 让本步有效输出数为零。[C15][C16][C14][C20]
- **判停与反分词**。`check_stop` 先检查 EOS、指定停止编号与长度，再按 `min_tokens` 决定是否检查重复。`BaseIncrementalDetokenizer.update` 将编号逐步还原成文本。[C8][C5]

数值出处与核验范围：正文的 6 词教学小词表 `E`、按六项示意词表切分、隐藏维度宽度 `4`、1 层教学结构，以及提示词 `"我喜欢"`、`temperature = 0`、`max_tokens = 2` 均为方便入门理解的教学人为设定（与 `embedding.md`、`lm-head.md` 共用同一教学词表与首轮分数设定）[A]；Host CPU / HBM 显存 / AI Core 三地盘概括由执行与存储边界归纳得出[I]；两轮词表分数 `logits₁ = [-0.4, -0.5, 0.2, 2.1, 0.8, 1.0]`、`logits₂ = [-0.8, -1.3, 0.0, 1.0, -0.4, 1.6]`、`T = 1` 概率（`52.3% / 17.4% / 14.3%`）、贪心选词、`KV cache` 终态少 `1` 格以及 `Qwen3-8B` / `Qwen3-30B-A3B` 逐站张量维度与每词 KV 字节均由模型配置与算式推导得出[D]；代码核验只确认执行路径，未测量新基线的逐层 NPU 时延。
