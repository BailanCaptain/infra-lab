---
id: mla
title: MLA：多个注意力头怎样共用一条压缩后的历史向量
type: concept
summary: >-
  MLA（Multi-head Latent Attention，多头潜在注意力）把每个位置的多头 K、V 压成一条共享低秩潜向量存入 KV cache，解码时通过矩阵吸收与解耦 RoPE 避免逐位置展开，并在昇腾 NPU 上结合 MLAPO 融合前处理与分形 NZ 优化访存。
aliases:
  - MLA
  - Multi-head Latent Attention
  - 多头潜在注意力
  - 潜向量
  - latent
  - kv_lora_rank
  - q_lora_rank
  - 低秩压缩
  - 矩阵吸收
  - absorb
  - decoupled RoPE
  - 稀疏 MLA
  - kv_b_proj
  - q_b_proj
  - mlapo_keep_prefill_weights
  - W_UK_T
  - maybe_trans_nz
chapters:
  - '02'
order: 30
sources:
  - 'https://arxiv.org/html/2405.04434v5'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'vllm@ced6857a:vllm/config/model.py#L1512-L1545'
  - 'vllm@ced6857a:vllm/config/model.py#L1920-L1940'
  - 'vllm@ced6857a:vllm/model_executor/utils.py#L70-L143'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/mla_v1.py#L1270-L1360'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/mla_v1.py#L1498-L1524'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/mla_v1.py#L1765-L1860'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/mla_v1.py#L3495-L3530'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/utils.py#L665-L676'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L862-L943'
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/glm5next/attention.py#L140-L230'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: attention-qkv
    kind: builds-on
    note: 多头打分、softmax 和 V 汇合在那里讲；本页只改历史怎样存、怎样读
  - to: kv-cache
    kind: builds-on
    note: MLA 的核心目标是把每个位置写入 KV cache 的多头键值压成一条共享潜向量
  - to: rope
    kind: builds-on
    note: 旋转位置编码会阻断 K 上投影的矩阵吸收，因此标准 MLA 另存解耦 RoPE 段
  - to: gqa
    kind: alternative-to
    note: GQA 靠多个查询头共用同一组 K/V 减缓存；MLA 靠共享潜向量与逐头上投影在更低缓存下保持各头独立 K/V
  - to: linear-attention
    kind: alternative-to
    note: 线性注意力把历史压进固定大小的递推矩阵状态，与按位置保存潜向量的 MLA 形成互补路线
contradicts: []
updated: '2026-12-07'
origin: gap
legacyAnchors:
  放到-glm-双机一个-token-走过一层稀疏-mla: 稀疏选择与零维-nope-变体案例入口
  一个-token-怎样走过一层稀疏-mla: 稀疏选择与零维-nope-变体案例入口
  glm-的这一配置不保存-rope-段: 稀疏选择与零维-nope-变体案例入口
  稀疏选择是压缩之上的另一层机制: 稀疏选择与零维-nope-变体案例入口
  怎么开: 常用部署配方复制即跑
  常见误解: 融合算子回退与配置约束核对
  生产边界与防坑速查表: 融合算子回退与配置约束核对
---

## 每个历史位置都要把各个头的 K 和 V 全存下来吗？

[Attention（注意力）](attention-qkv.md)让当前位置回头读前文：用查询向量 `query` 与每个历史位置的键向量 `key` 打分，再按权重汇总值向量 `value`。多头注意力把这件事拆成几十套独立的注意力头并行计算；为了避免生成时每步重算旧词，推理引擎把所有历史位置的 `K`、`V` 存入 [KV cache](kv-cache.md)（键值缓存）——头数越多、上下文越长，显存和每步读取带宽就成倍膨胀。

**MLA（Multi-head Latent Attention，多头潜在注意力）**先从隐藏向量（层间传递的特征向量 `hidden`）投影出一条较短的共享潜向量（latent）写入 KV cache；计算注意力时，再通过各头专属的上投影矩阵还原，或利用矩阵吸收直接用潜向量参与打分与汇合。

进入公式推演前，先看清核心存储与计算差异——**传统 MHA 逐头保存展开的完整 `K`/`V` 张量 vs MLA 仅存紧致潜向量 `c_t^KV` 与独立位置键 `k_t^R`，并在解码时靠矩阵吸收免解压直算注意力**：

```wiki-diagram
file: mla-plate-vacuum-latent-roll
```

打个比方：普通多头注意力给每个头各抄一份完整笔记；MLA 只记一份所有头共用的精炼摘要，哪个头要读，就用自己的「读法矩阵」从摘要里还原出自己那份 `K` 和 `V`。摘要短，存的就少；各头读法不同，还原出来的 `K`、`V` 依然各不相同。

```wiki-diagram
file: mla-intuition
```

图从上往下读五步：

1. **压缩**：新位置的隐藏向量乘一块所有头共用的下投影矩阵，得到潜向量 $c$，不再逐头各算一份 `K`、`V` 去存。
2. **只存潜向量**：KV cache 里每个位置只留一条 $c$（标准 MLA 另附一小段旋转位置向量）。
3. **取出可见历史**：普通密集 MLA 读取因果范围内的全部历史位置（上图用「`10` 个历史槽位里挑出 `4` 个实色格」同时示意了可叠加稀疏选位的场景；若不做稀疏选择则全部实色格均参与读取，稀疏选位详见[稀疏注意力](sparse-attention.md)）。
4. **展开（或吸收）**：每个头用自己的上投影矩阵从 $c$ 还原出 $K_i$ 和 $V_i$——这只是数学定义；解码推理时通常会把展开「吸收」到查询和输出投影两侧，全程不显式展开。
5. **照常做注意力**：多头打分、Softmax（归一化成和为 `1` 的概率权重）、按权重汇合 `V`，与普通注意力完全一致。MLA 改的是历史怎么存、怎么读，不改注意力本身。

## 为什么要压，代价在哪？

**KV cache 的显存占用和解码（Decode，逐词生成）每步读取流量，都与「每位置每层存多少个数」成正比。** 省缓存主要有两条主流路线：

- **[GQA（Grouped-Query Attention，分组查询注意力）](gqa.md)**：让多个查询头直接共用同一份 `K`、`V`（例如主基线标尺 `Qwen3-8B` 用 `32` 个查询头共享 `8` 个 KV 头），代价是同组查询头看到的 `K`、`V` 完全相同。
- **MLA**：所有头只共用一条低秩潜向量，读出时各头仍有各自独立的上投影矩阵，还原出的 `K`、`V` 互不相同。以 DeepSeek-V2/V3 典型 `576` 维配置计，其单层缓存远小于 MHA（省 `56.9×`）与 8-KV 头 GQA（省 `3.56×`），虽为单 KV 头 MQA（`256` 维）的 `2.25×`，却凭借各头独立上投影在效果上明显胜过 MQA 与同缓存 GQA，并优于标准多头注意力（MHA）。

**MLA 到底省多少？** 以 DeepSeek-V2 / V3 的标准 MLA 维度对照同规模 MHA、`Qwen3-8B` GQA 与单 KV 头 MQA（按模型配置维度公式静态推导单位置、单层主缓存元素数）：

| 方案（单位置、单层主缓存，配置公式推导） | 计算式 | 缓存数值个数 | 相对 128 头 MHA 压缩比 |
| --- | --- | --- | --- |
| 普通多头 MHA（`128` 头 × `128` 维） | $128 \times (128 + 128)$ | `32,768` | `1×` |
| 标准 GQA（`Qwen3-8B`：`8` KV 头 × `128` 维） | $8 \times (128 + 128)$ | `2,048` | `16×` |
| 标准 MLA（DeepSeek-V2/V3：`512` 潜 + `64` RoPE） | $512 + 64$ | **`576`** | **`56.9×`**（为 8-KV GQA 的 `1/3.56`，MQA 的 `2.25×`） |
| 极端单头 MQA（`1` KV 头 × `128` 维） | $1 \times (128 + 128)$ | `256` | `128×`（缓存最小，但全头共用同份 K/V 损精度） |

省下几十倍主缓存，要付出四笔工程代价：

1. **必须按 MLA 结构从头或继续训练**：下投影与上投影都是可学习权重，不能把训好的普通 GQA/MHA 模型直接改成 MLA 还指望输出不变。
2. **读取时多做矩阵乘，且潜空间更宽**：吸收后，每个查询头要在 `512` 维潜空间里点积，比原本的 `128` 维宽四倍；省下的显存和带宽有一部分换成了算力，最终快慢取决于历史长度与融合内核实现。
3. **张量并行（TP）切不开潜向量**：[TP（张量并行，把单层注意力头切分到多张卡）](tensor-parallel.md)能把 GQA 的 KV 头平分给各卡，在上述采用低秩 Q 的 DeepSeek-V2/V3 算例中，普通 TP 切分 `q_b_proj`、`kv_b_proj` 与 `o_proj` 的头维度。若未采用低秩 Q，切分的是 `q_proj` 而非 `q_b_proj`。潜向量是所有头共用的单一向量，因此 TP 组内**每张卡都必须存完整一份潜向量**，不能按卡数除以 $T$。
4. **RoPE 旋转位置编码会挡住吸收**：直接对展开后的 `K` 做旋转会把随相对位置 $(t - s)$ 变化的旋转矩阵夹在查询与上投影之间，导致无法脱离历史位置提前把上投影吸收进查询，标准 MLA 为此必须另拆一小段解耦位置通道（下节详解）。

## 低秩压缩：一条潜向量怎样变回每个头的 K 和 V

全页采用行向量记法（向量写在左边，乘右边的矩阵）。设 $h_t$ 为位置 $t$ 的隐藏向量，所有头共用的下投影矩阵为 $W_{DKV}$，第 $i$ 个头的上投影矩阵为 $W_{UK_i}$ 和 $W_{UV_i}$：

$$c_t = h_t W_{DKV} \;\;(\in \mathbb{R}^{1 \times d_c}), \qquad k_{t,i} = c_t W_{UK_i}, \qquad v_{t,i} = c_t W_{UV_i}$$

KV cache 里只存 $c_t$。因为潜向量宽度 $d_c$ 远小于「头数 × 每头维度」，整个投影相当于把大矩阵拆成两片窄矩阵相乘、矩阵秩不超过 $d_c$，因此称为**低秩压缩**。

用一组小整数走一遍（教学示意）：隐藏向量 `4` 维，潜向量 `2` 维（$d_c = 2$），`2` 个头，每头 `K`、`V` 各 `2` 维，位置 `0` 的隐藏向量 $h_0 = [1, 1, 0, 1]$：

```wiki-diagram
file: mla-lowrank-calc
```

| 步骤（教学示意） | 算式 | 结果 | 是否进 KV cache |
| --- | --- | --- | --- |
| 压缩潜向量 $c_0$ | $h_0 W_{DKV} = [1{\cdot}1 + 1{\cdot}0 + 0{\cdot}1 + 1{\cdot}0,\; 1{\cdot}0 + 1{\cdot}1 + 0{\cdot}0 + 1{\cdot}1]$ | `[1, 2]`（仅 `2` 个数） | **是（唯一存入项）** |
| 还原头 1 的 $k_{0,1}, v_{0,1}$ | $c_0 W_{UK_1} = [1{\cdot}1 + 2{\cdot}0,\; 1{\cdot}2 + 2{\cdot}1]$；$c_0 W_{UV_1} = [1{\cdot}1 + 2{\cdot}1,\; 1{\cdot}1 + 2{\cdot}0]$ | $k_{0,1}=[1,4]$，$v_{0,1}=[3,1]$ | 否（用时展开/吸收） |
| 还原头 2 的 $k_{0,2}, v_{0,2}$ | $c_0 W_{UK_2} = [1{\cdot}0 + 2{\cdot}1,\; 1{\cdot}1 + 2{\cdot}0]$；$c_0 W_{UV_2} = [1{\cdot}0 + 2{\cdot}1,\; 1{\cdot}1 + 2{\cdot}1]$ | $k_{0,2}=[2,1]$，$v_{0,2}=[2,3]$ | 否（用时展开/吸收） |

同一条 $c_0 = [1, 2]$，头 1 与头 2 还原出截然不同的键和值；原本要存 `8` 个数，现在只需存 `2` 个数。实际模型比上述骨架多两处工程设计：

- **写入前做 RMSNorm**：对 $c_t$ 做一次 [RMSNorm](mlp-residual-norm.md#rmsnorm-怎样调整向量尺度)（按均方根缩放的轻量归一化）以稳定训练数值，再写入缓存。
- **查询 Q 也走低秩压缩但不进缓存**：例如 DeepSeek-V2/V3 设 `q_lora_rank = 1536` 先压再展开以节省训练期激活显存；但 `Q` 只服务当前位置、用完即丢，**绝不写入 KV cache**（缓存中只存 `kv_lora_rank` 与可选 `qk_rope_head_dim`）。

想在三维空间里连续观察低秩压缩与多头展开，可打开[模型探索：低秩 Q 与 KV](#/model?view=play&segment=28)。

## 吸收：不展开也能打分和汇合

**矩阵吸收（absorb）解决的核心痛点是：Decode 每生成一个新 token，如果先把成千上万个历史潜向量逐一展开成几十个头的 `K`、`V` 再算注意力，既狂增矩阵乘，又把压缩省下的显存搬运量全吐了回去。** 吸收利用矩阵乘法结合律，把展开矩阵挪到查询一侧与汇合之后，让历史从头到尾只以潜向量形态参与计算。

接着上节的 `2` 维教学算例（教学示意）：设当前位置头 1 的查询 $q = [2, 1]$。先还原算法用 $W_{UK_1}$ 把 $c_0$ 还原成 $k_{0,1} = [1, 4]$ 再与 $q$ 点积；吸收算法先把 $W_{UK_1}$ 转置（行列互换，记为 $W_{UK_1}^\top$）乘进 $q$，得到潜空间查询 $\tilde{q} = [4, 1]$，再直接与 $c_0$ 点积：

```wiki-diagram
file: mla-absorb-calc
```

两边都精准得到 `6`：四个乘积之和只是先加哪几项的括号不同。优势在历史变长时立刻爆发——再加一个历史位置 $c_1 = [2, 0]$，$\tilde{q} = [4, 1]$ 只需算一次就能通用于全部历史位置；`V` 侧同理，先按 Softmax 权重把所有历史潜向量加权汇总，最后只乘一次 $W_{UV_1}$：

| 计算项（头 1 读位置 `0`、`1`，教学示意） | 先还原路径 | 吸收路径（$\tilde{q}=[4,1]$ 共用） | 结果 |
| --- | --- | --- | --- |
| 位置 `0` 打分 | $q \cdot k_{0,1} = [2,1]\cdot[1,4]$ | $\tilde{q} \cdot c_0 = [4,1]\cdot[1,2]$ | `6` |
| 位置 `1` 打分 | $q \cdot (c_1 W_{UK_1}) = [2,1]\cdot[2,4]$ | $\tilde{q} \cdot c_1 = [4,1]\cdot[2,0]$ | `8` |
| 归一化权重（保留两位小数） | $\text{softmax}([6,8]\div\sqrt{2}) = \text{softmax}([4.24, 5.66])$ | 同左 | `[0.20, 0.80]` |
| `V` 汇合输出 | $0.20\,(c_0 W_{UV_1}) + 0.80\,(c_1 W_{UV_1})$ | $(0.20\,c_0 + 0.80\,c_1)W_{UV_1} = [1.8, 0.4]W_{UV_1}$ | `[2.2, 1.8]` |

把一般形式写出来：设历史潜向量按行排成矩阵 $C$，第 $i$ 个头的打分与汇合分别改写为：

$$q_i K_i^\top = (q_i W_{UK_i}^\top) C^\top, \qquad p_i V_i = (p_i C) W_{UV_i}$$

有两个极易弄混的要点必须记住：

1. **Softmax 缩放仍按原逻辑头宽算，绝不按潜向量宽度算**：吸收不改变点积数值，分母依然是 $\sqrt{d_{\text{qk}}}$（DeepSeek-V2/V3 为 $\sqrt{128 + 64} = \sqrt{192}$，零 RoPE 变体按内容头宽 $\sqrt{d_{\text{nope}}}$），而不是 $\sqrt{512}$。
2. **Prefill 与 Decode 走两条物理路径**：**长 Prefill 阶段**新查询多、算术强度高，常将本轮及已缓存前文显式展开成多头 `K`、`V`，用高密度大矩阵乘吃满算力；**Decode 阶段**新查询极少而历史极长，走矩阵吸收把同一份潜缓存 $C$ 同时当作 `K` 和 `V` 直接读入融合内核（昇腾后端具体执行链见下方专节）。

## RoPE 为什么要另存一段

[RoPE（Rotary Position Embedding，旋转位置编码）](rope.md)按位置把查询和键旋转一定角度。如果直接把旋转矩阵施加在展开后的键 $K_i$ 上，位置 $t$ 与历史位置 $s$ 打分时，中间就会夹进随相对位置 $(t - s)$ 变化的旋转矩阵 $R(t - s)$——矩阵乘法仍满足结合律，但因 $R(t - s)$ 依赖每个历史位置 $s$ 且与上投影矩阵 $W_{UK_i}^\top$ 不可交换，无法提前合并出一条与历史位置无关的统一投影 $\tilde{q}_i = q_i W_{UK_i}^\top$，**矩阵吸收当场失效**。

```wiki-diagram
file: mla-fig-decoupled-rope
```

工程上有两条解法：

- **标准方案：Decoupled RoPE（解耦旋转位置编码，DeepSeek-V2/V3）**：把位置信息拆到独立窄通道——每个头多算一段 `64` 维带 RoPE 的查询 $q_i^R$，所有头共用一条 `64` 维已旋转共享键 $k_s^R$ 存入缓存。主体 `512` 维不含旋转、照常做矩阵吸收，位置通道单独做点积后再与主体分数相加，代价是每位置多存 `64` 个数（合计 `576` 维）。
- **极简变体：零维 NoPE（`qk_rope_head_dim = 0`）**：在混排了线性注意力层（自带位置递推与短卷积）的混合架构中，可直接去掉 RoPE 通道，每位置只存 `512` 维纯潜向量，吸收零阻碍。注意源码中「不旋转位置切片（`use_mla_rope=False` 走 `_exec_kv_no_rope`，仍把未旋切片写入缓存）」与「位置段宽字段 `qk_rope_head_dim == 0`（走 `_exec_kv_mla_nope`，缓存零位置段）」是两个不同分支。

### 每个位置缓存多少字节

一个 MLA 层每个位置存「潜向量 + 可选 RoPE 段」共 $d_c + d_h^R$ 个数，单层每位置字节数为 $(d_c + d_h^R) \times b_{\text{dtype}}$。vLLM 在规格和预算里把 MLA 层固定记作 **`1` 个 KV 头**、头宽 $d_c + d_h^R$（即便模型配置里的 `num_key_value_heads` 写着 `64` 或 `128`，也不可将该逻辑头数直接代入 GQA 公式），**没有普通注意力的系数 `2`**，且在 TP 切分下每卡都存这一整份（不可除以 TP 卡数）。

以 DeepSeek-V2/V3（`512 + 64 = 576` 维、`BF16` 每数 `2 B`）为例，单层每 token 仅占 `1,152 B`（`1.125 KiB`），不到 `Qwen3-8B` 单层 `4 KiB`（`8` KV 头 × `128` × `2` × `2 B`）的三分之一。你可以用下面的随文标尺即时换算不同模型和 TP 下的压缩比：

```wiki-tool
tool: formula-ruler
mode: mla-compression
model: qwen3-8b
title: 随文活体算例标尺 · 标准 KV 与 MLA 潜向量压缩对照
summary: 对照当前目标机器模型的单 token 缓存与 DeepSeek MLA 潜向量规则，或一键切至 MLA 样例实算压缩比与跨 TP 复制特征。
```

## 昇腾 MLA 执行链：MLAPO 融合前处理、NZ 排布与多后端耦合

把数学结构落到昇腾 NPU 上，`vllm` 与 `vllm-ascend`（以 `AscendMLAImpl` 与 `AscendMLAMetadataBuilder` 为核心）并不是简单照搬公式，而是围绕**规格识别、保址权重拆分、融合前处理核、分形排布与多并行耦合**搭起了一条完整执行链：

1. **自动识别与 `VLLM_MLA_DISABLE` 逃生阀**：当模型配置包含 `kv_lora_rank`、`qk_nope_head_dim`、`qk_rope_head_dim` 与 `v_head_dim` 时，上游 `ModelConfig.is_deepseek_mla` 自动触发 MLA 路径，并把每卡缓存头数固定记为 `1`，无需手动打开开关。只有显式设置环境变量 `VLLM_MLA_DISABLE=1` 才会退回展开式普通 KV 存储——它仅用于精度核对，生产开启会让显存暴涨数十倍。
2. **加载后拆权重与图捕获保址刷新**：模型加载完成后，`AscendMLAImpl.process_weights_after_loading` 会把 `kv_b_proj`（强断言必须为未量化的 `UnquantizedLinearMethod`）拆成 `W_UK_T` 与 `W_UV`，并调用 `replace_parameter(..., prefer_copy=True)` 就地刷新张量内容。这样在开启 [ACL Graph（图捕获）](acl-graph.md)或强化学习（RL）热更新权重后，已捕获算子引用的显存地址依然有效。另外，若模型单卡头数不是 `2` 的幂（例如 `20` 头），昇腾注意力算子会在初始化阶段把逻辑头数补齐到下一个 `2` 的幂。
3. **MLAPO 融合前处理（`npu_mla_prolog_v3`）与 `W_UK_T` 分形 NZ 互斥**：昇腾将解码步的 Q/KV 下投影、归一化、旋转位置编码与潜向量写块融合成单算子 `npu_mla_prolog_v3`（统称 **MLAPO**）。`AscendConfig.enable_mlapo` 默认开启，但生效受严格门禁约束：
   - **硬件与部署角色**：在 A2/A3 硬件上，`enabling_mlapo` 默认仅在 **PD（预填充与解码分离）** 的解码节点（`is_kv_consumer` 且非预填节点）开启；具备 `UNRESTRICTED_MLAPO` 能力的硬件平台则不限 PD 角色。草稿模型（`runner_type == "draft"`）强制不走 MLAPO。
   - **权重方案与按层回退**：A2/A3 要求 `fused_qkv_a_proj` 为 `W8A8`、`W8A8-MXFP8` 或 `INT8 W8A8_DYNAMIC` 量化权重（A5 等具备 `MLAPO_NATIVE_WEIGHTS` 能力的硬件支持原生浮点权重）；若部分层权重类型不兼容，该层会自动关闭 MLAPO 并打一次警告回退到常规路径。
   - **运行期门禁与 `W_UK_T` NZ 互斥**：`npu_mla_prolog_v3` 仅在纯 Decode（`num_prefills == 0`）、单步解码 token 数不超过 `1024`（`MLAPO_MAX_SUPPORTED_TOKENS`）且未启用 PCP 解码分片时触发。凡是开启 `enable_mlapo` 或 `fa_quant_layer`（FA 量化层），**`W_UK_T` 均不可转为昇腾分形 NZ 格式**；只有两者均关闭时，后处理才会对 `W_UK_T` 调用 `maybe_trans_nz`。
   - **D 节点预填权重释放与 `mlapo_keep_prefill_weights`**：在 A2/A3 的纯 PD 解码节点上，当 `enable_mlapo=True`、未开 DCP/PCP 解码分片且 `max_num_batched_tokens <= 1024` 时，后端默认会把不再被 MLAPO 路径引用的预填投影权重（`fused_qkv_a_proj` 与 `q_proj`）置空释放以省显存；但如果该解码节点在运行期因抢占、回退或重算触发了本地 Prefill，就会因解引用已释放权重而报 `UndefinedTensorImpl` 崩溃。在 `--additional-config` 中设置 `"mlapo_keep_prefill_weights": true` 即可保留预填权重，以少量 HBM 换取长稳运行。
4. **KV NZ、稀疏 MLA（SFA / DSA）与 TP/PCP/DCP 并行耦合**：`enable_kv_nz` 将潜向量缓存转为昇腾分形 NZ 排布，但强约束为**仅限非稀疏 MLA 的 PD 解码节点**；叠加稀疏 MLA（`SFA` / `DSA`）时，可通过 `cache_dtype` 触发 `enable_sparse_sfa_c8`（`fp8`/`int8`）或 `enable_sparse_sfa_turboquant` 压缩主潜缓存，索引器缓存量化开关 `enable_sparse_li_c8` 与 `enable_sparse_li_c4` 底层严格互斥。跨版本引入的融合门控 `qkv_a_gate_fused` 禁 MLAPO、DCP 查询头复制（`dcp_q_replicate_enabled` 自动聚合 `w_uk_t`）以及 `_exec_kv_no_rope` 的静态 FP8 量化（`use_quant_flashmla`）演进节奏详见**文末「对照源码 · [版本差异](#版本差异)」**。

下面这张全景架构图把上述入口低秩压缩、双 NoPE 写缓存分支、卡上常驻 `STATE` 与 Prefill 展开 / Decode 吸收 + MLAPO 融合前处理串成一幅对照地图：

```wiki-diagram
file: mla-fig-latent-absorb
```

## 稀疏选择与零维 NoPE 变体案例入口

**MLA 决定「每个位置存成什么形状」，稀疏选择决定「这次查询只读哪些历史位置」，两者正交且可叠加。** 当模型把 MLA 与动态选位（[稀疏注意力](sparse-attention.md)）结合时，主缓存仍须完整保留全部历史潜向量（供后续查询重新挑中），并额外增加索引器（indexer）压缩缓存与尾状态，估算单层显存时不能只算主潜向量。

双机 `GLM-5.3-Flash`（`11` 主干层 + `1` MTP 层稀疏 MLA，`64` 头、`256` 维、`qk_rope_head_dim = 0` 零维 NoPE、加载即释放 `kv_b_proj` 全程吸收）的逐卡六步张量流转、配置表与 `SFA C8` 量化细节已完整归档至独立案例分册：[GLM-5.3-Flash 分册一：稀疏 MLA 与零维 NoPE](glm-5-3-flash-attention-and-dsa.md#稀疏-mla-与零维-nope潜向量压缩矩阵吸收与非-gqa-路线)与[分册三：异构双池状态](glm-5-3-flash-kv-and-mtp.md#混合模型到底要保留哪几类状态)。

## 常用部署配方（复制即跑）

MLA 由模型配置自动触发，以下两条为昇腾生产中最常用的单条启动命令（请将模型路径、TP 卡数与 PD 连接参数替换为实际集群配置）：

**配方 1：标准 MLA 模型一体化部署（自动启用低秩潜缓存与 Decode 吸收）**

```bash
vllm serve /models/DeepSeek-V3-W8A8 \
  --tensor-parallel-size 8 \
  --max-model-len 32768 \
  --gpu-memory-utilization 0.90 \
  --quantization ascend
```

> 若自行使用量化工具导出 MLA 模型权重，请确认权重配置已将 `kv_b_proj` 列入量化豁免名单，否则启动期权重后处理会直接触发 `AssertionError`。

**配方 2：PD 分离架构中的 Decode 节点（开启 KV 分形 NZ + MLAPO 并保留预填权重防重算崩溃）**

```bash
vllm serve /models/DeepSeek-V3-W8A8 \
  --tensor-parallel-size 8 \
  --max-model-len 32768 \
  --max-num-batched-tokens 1024 \
  --gpu-memory-utilization 0.90 \
  --quantization ascend \
  --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer","kv_port":"30100","kv_connector_extra_config":{"prefill":{"dp_size":1,"tp_size":8},"decode":{"dp_size":1,"tp_size":8}}}' \
  --additional-config '{"enable_kv_nz":true,"enable_mlapo":true,"mlapo_keep_prefill_weights":true}'
```

上线前可用 [推理工作台](#/tools) 核对 `--additional-config` 与 PD/量化组合冲突，或对照 [昇腾附加配置体系](ascend-config-system.md) 查阅 MLA 与图捕获、KV 量化的联动关系。

## 融合算子回退与配置约束核对

按排查优先级从「静默回退/忽略」→「运行期稳定性与显存隐患」→「启动期硬拦截」排序：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **MLAPO 在 A2/A3 非 PD-D、非兼容权重或超长步自动回退** | `enabling_mlapo` 在无 `UNRESTRICTED_MLAPO` 硬件上仅对 PD 解码节点生效；层权重不满足 `W8A8`/`MXFP8`/`INT8 W8A8_DYNAMIC`（A5 支持原生浮点）、含 Prefill、单步解码 `> 1024` token 或开启 PCP 解码分片时回退 | 不报错但静默退回普通预处理（权重不兼容仅打一次 warning），且开启 MLAPO 时 `W_UK_T` 不转 NZ；排查性能未达预期时先核对部署角色、量化方案与步长上限 |
| **混淆 `_exec_kv_no_rope` 与 `_exec_kv_mla_nope`** | `use_mla_rope=False` 仍为位置切片留存未旋槽位；仅 `qk_rope_head_dim == 0` 才走零宽纯潜向量写缓存 | 静默不报错，导致自定义 MLA 模型缓存宽度与预期不符；排查时须同时核对 `qk_rope_head_dim` 与 `use_mla_rope` 两个字段 |
| **PD 解码节点 MLAPO 释放预填权重后触发本地重算崩溃** | A2/A3 PD-D 节点上 MLAPO 已生效，未启用 DCP 或 PCP 解码分片，`max_num_batched_tokens <= 1024` 且默认 `mlapo_keep_prefill_weights=False` 时，加载后会释放 `fused_qkv_a_proj` 与 `q_proj` 权重 | 一旦发生抢占、回退或本地重算 Prefill，解引用空权重触发 `UndefinedTensorImpl` 崩溃；在 `--additional-config` 中设 `"mlapo_keep_prefill_weights": true` 保留权重 |
| **误把 `VLLM_MLA_DISABLE=1` 当通用提速项** | 该环境变量禁用上游 `use_mla` 识别，强制回退展开式普通 KV 存储 | 显存容量瞬间暴涨数十倍极易 **OOM（显存溢出）**，仅用于离线精度核对 |
| **`kv_b_proj` 不支持权重线性量化** | `process_weights_after_loading` 强断言 `kv_b_proj.quant_method` 为 `UnquantizedLinearMethod` | 加载期直接 `AssertionError`；务必将 `kv_b_proj` 列入量化豁免名单 |
| **头数不能被 TP 卡数整除** | 建层校验 `assert num_heads % tp_size == 0` | 启动期断言失败；选择能整除 `num_attention_heads` 的 TP 并行度 |
| **`enable_kv_nz` 仅限非稀疏 MLA 解码侧** | `AscendConfig` 强检 `is_deepseek_mla and not use_sparse` 且必须为 PD 解码节点（`is_kv_consumer`） | 违规开启启动即抛 `RuntimeError` 或 `NotImplementedError` |
| **`mlapo_keep_prefill_weights` 配置守卫** | 仅当同时满足 MLA 模型且 `enable_mlapo=True` 时才允许设为 `True` | 在非 MLA 模型或关闭 MLAPO 时开启直接抛 `ValueError` |
| **稀疏索引器 `LI C8 / C4` 互斥派生** | 内部标志 `enable_sparse_li_c8` 与 `enable_sparse_li_c4` 由 `attention_config.indexer_kv_dtype` 互斥派生（其中 `enable_sparse_li_c4` 属非用户输入键），配置校验另对两者做互斥断言 | 用户侧应通过 `attention_config.indexer_kv_dtype` 选择单一量化精度，而非手工组合内部开关；若编程态同时置为 `True` 将触发 `ValueError` |

## 对照源码

### 源码位置

- **四版本演进对照**：`v0.30.0` → `v0.32.0rc`（融合门控 `qkv_a_gate_fused` 禁 MLAPO）→ `v0.34.0`（DCP 查询复制 `dcp_q_replicate_enabled` 聚合 `w_uk_t` 与 `_exec_kv_no_rope` 静态 FP8 量化 `use_quant_flashmla`）→ `main` 的逐项变化见**上方版本切片**。
- **论文与标尺配置**：MLA 低秩联合压缩、矩阵吸收推导、Decoupled RoPE（`512 + 64 = 576`）及与 GQA/MQA 的效果对比见 DeepSeek-V2 论文[S1]；`Qwen3-8B` GQA 对照维度见官方配置[S2]。
- **上游 `vllm` 核心实现（`vllm@ced6857a`）**：`ModelConfig.is_deepseek_mla` 与单 KV 头记账 `get_num_kv_heads` 见 `vllm/config/model.py#L1512-L1545`[C3]；`use_mla` 与环境变量 `VLLM_MLA_DISABLE` 开关见 `vllm/config/model.py#L1920-L1940`[C4]；保址参数刷新工具 `replace_parameter` 见 `vllm/model_executor/utils.py#L70-L143`[C5]。
- **昇腾 `vllm-ascend` 核心实现（`vllm-ascend@c09d3e20`）**：`kv_b_proj` 未量化断言、拆出 `W_UK_T`/`W_UV`、`replace_parameter(..., prefer_copy=True)` 保址刷新、MLAPO 权重兼容性检查及与 `maybe_trans_nz` 互斥逻辑见 `vllm_ascend/attention/mla_v1.py#L1270-L1360`[C6]；PD 解码节点释放预填权重与 `mlapo_keep_prefill_weights` 守卫见 `vllm_ascend/attention/mla_v1.py#L1498-L1524`[C7]；不旋转切片 `_exec_kv_no_rope` 与零宽 `_exec_kv_mla_nope` 双写缓存分支见 `vllm_ascend/attention/mla_v1.py#L1765-L1860`[C8]；运行期 MLAPO 纯 Decode 与 `1024` token 上限分发门禁见 `vllm_ascend/attention/mla_v1.py#L3495-L3530`[C9]；`enabling_mlapo` 硬件与 PD-D 门禁见 `vllm_ascend/attention/utils.py#L665-L676`[C10]；`mlapo_keep_prefill_weights`、`enable_kv_nz`、`enable_sparse_sfa_c8` 及 `LI C8/C4` 互斥配置校验见 `vllm_ascend/ascend_config.py#L862-L943`[C11]；社区 `glm5next` 零维 NoPE 构造与头数整除 TP 校验见 `vllm_ascend/models/glm5next/attention.py#L140-L230`[C12]。
- **推导、示意与实测边界**：`4` 维隐藏 / `2` 维潜向量与 `2` 位置吸收点积算例为教学示意设定[A]；DeepSeek-V2 `56.9×` 压缩比（`32,768 ÷ 576`）[D]与单层 `1,152 B/tok`（`576 × 2 B`）为模型配置公式严格推导[D]；本站 `Ascend 910B3` 真机实测基线目前仅覆盖 `Qwen3-8B` 与 `Qwen3-30B-A3B`（GQA/MoE），**暂无 MLA 模型（如 DeepSeek 系列）的 910B3 真机实测数据**，不同上下文长度下 Prefill 展开与 Decode 吸收的真实时延拐点以及 MLAPO / KV NZ 的端到端增益取决于目标模型、硬件型号与 CANN 算子实现，需结合实机压测评估[I]。
