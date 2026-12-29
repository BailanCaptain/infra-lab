---
id: glm-5-3-flash-mhc-and-moe
title: GLM-5.3-Flash 分册二：mHC 四流残差、限幅 SwiGLU、288 专家与 W8A8 量化
type: concept
origin: direct
summary: >-
  集中解剖双机 16 卡 GLM-5.3-Flash 的骨干计算与量化账本：154,880 词表 TP8 并行与 MTP 共享 lm_head、mHC 四流残差与 20 轮 Sinkhorn 双随机混合、限幅 10 SwiGLU 前馈、288 选 8 Sigmoid 偏置 MoE 路由、W8A8 按层混合精度双账本及异步 MTP 位掩码边界。
aliases:
  - GLM mHC 与 MoE
  - GLM 四流残差与专家
  - GLM 限幅 SwiGLU
  - GLM W8A8 混合精度
  - Glm5NextMoE
chapters:
  - '09'
order: 120
sources:
  - 'https://huggingface.co/zai-org/GLM-5.3-Flash/blob/690b705278a3a58e538fcb37c2ca8b5f9511213c/config.json'
  - 'https://github.com/vllm-project/vllm-ascend/blob/0576b6471c7a35707920a665352391d33c77451c/docs/source/tutorials/models/GLM5.3-Flash.md'
  - 'https://www.modelscope.cn/models/Eco-Tech/GLM-5.3-Flash-w8a8/resolve/3121f187149ef2defa15f2b28adad10e272681d9/quant_model_description.json'
  - 'https://www.modelscope.cn/models/Eco-Tech/GLM-5.3-Flash-w8a8/resolve/9e55cbc8e2b19e20c63b08b916d2582f25a22504/quant_model_description.json'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L1403-L1539'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L2053-L2319'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next_mtp.py#L39-L191'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/fused_moe/experts_selector.py#L40-L130'
  - 'vllm-ascend@db701c1f:vllm_ascend/quantization/modelslim_config.py#L632-L736'
  - 'vllm-ascend@db701c1f:vllm_ascend/quantization/methods/w8a8_dynamic.py#L55-L100'
  - 'vllm@0fc695fc:vllm/v1/structured_output/utils.py#L1-L80'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/model.py#L119-L212'
  - 'vllm-ascend@4fdaeb39:csrc/torch_binding.cpp#L3503-L3530'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1318-L1332'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_triton.py#L144-L152'
  - 'vllm@62d4bc3c:vllm/v1/structured_output/__init__.py#L215-L224'
  - 'vllm@62d4bc3c:vllm/v1/structured_output/backend_xgrammar.py#L193-L205'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/model.py#L573-L594'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kda.py#L516-L527'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: mlp-residual-norm
    kind: variant-of
    note: 本分册承接 GLM 限幅 10 SwiGLU、四流入口压成一路及第 0/44/MTP 特殊层差异
  - to: layers-and-hidden
    kind: variant-of
    note: 本分册承接 GLM 45 层交替排布、mHC 四流残差与 20 轮 Sinkhorn 双随机投影及 135 MiB 开销账
  - to: lm-head
    kind: variant-of
    note: 本分册承接 GLM TP8 分段打分、All-Gather 拼回 154,880 分数与 MTP 共享输出头
  - to: sampling
    kind: variant-of
    note: 本分册承接 GLM 双机 8 卡各采一遍只交回 0 号卡及 MTP 1+3 候选验证路径
  - to: quantization
    kind: variant-of
    note: 本分册承接 GLM 两版 ModelSlim 描述文件按层回退清单与 17.72 GiB 路由专家主体账
  - to: quantization-methods
    kind: variant-of
    note: 本分册承接 GLM 两版 W8A8 描述快照边界（仅记录逐层精度，不可反推离线校准样本与平滑/补偿算法）
  - to: quantization-evaluation
    kind: variant-of
    note: 本分册承接 GLM 双机 20.58/20.81 GiB 静态推算与五步验收闭环（推导不等于实机评测已完成）
  - to: device-memory
    kind: variant-of
    note: 本分册承接 GLM 语言权重子账 20.58/20.81 GiB 与预算假设 21 GiB 双口径对账
  - to: glm-5-3-flash
    kind: builds-on
    note: 沿用 45 层总览骨架，集中收拢从词表进出、mHC 四流到 288 专家 MoE 与量化的全部推导
  - to: glm-5-3-flash-two-node
    kind: builds-on
    note: 沿用双机 16 卡（TP8/DP2/EP16）W8A8 部署前提与 3,855/3,908 块预算口径
  - to: token
    kind: variant-of
    note: 本分册承接 GLM-5.3-Flash 的 154,880 三段词表、ignore_merges 直查、special 属性边界与 R1 16-token 实测
  - to: matmul-and-weights
    kind: variant-of
    note: 本分册承接 GLM-5.3-Flash 按层 W8A8 混合精度清账、前三层稠密 TP8 12/6 MiB 分片、42 层 MoE 与场景 M 算术强度
  - to: one-request
    kind: builds-on
    note: 承接单请求主线第 4 站，展开 mHC 四路残差、288 选 8 专家与 W8A8 量化逐层账本
contradicts: []
updated: '2026-12-29'
---

标准稠密模型沿着单条残差流与普通 SwiGLU 穿过每一层；`GLM-5.3-Flash` 则在 `45` 层主干里叠加了四流残差（mHC）、限幅 SwiGLU、`288` 选 `8` 加共享专家的双支 MoE，以及按层混合精度量化（W8A8）与多词草稿验证（MTP）。本分册沿用例外 B 历史绑定案例（两台 8 卡 Atlas 800 A2、`TP8 / DP2 / EP16`、`vllm@0fc695fc` + `vllm-ascend@db701c1f`，部署前提见[我们的部署](glm-5-3-flash-two-node.md#部署前提)），集中核算词表、mHC、前馈、MoE、量化与结构化输出账本。

## 词表进出与分段采样：154880 词表并行、共享 lm_head 与 MTP 验证

**分词入口与三段词表边界。** `GLM-5.3-Flash`（配置 `690b7052`）使用带 `ignore_merges` 直查优化的字节级 BPE（Byte-Pair Encoding，字节对子词切分）分词器：正则预切分覆盖全 `256` 字节无未知标记，若整段已在词表中直接查号跳过归并。其文本词表维度 `vocab_size = 154,880`，由三段构成：

| 编号区间 | 行数 | 角色与判停边界 |
| --- | --- | --- |
| `0 – 154819` | `154,820` | 基础 `256` 单字节与 BPE 子词/常用词 |
| `154820 – 154855` | `36` | 新增控制符与占位符：仅 `18` 个标为 `special=true`，其余 `18` 个含 `<think>`、`</think>` 为 `special=false`（故跳过特殊符仍保留思考标签） |
| `154856 – 154879` | `24` | 权重矩阵存在但分词器从不产出的预留行（手动传 `prompt_token_ids` 仍可通过上界校验） |

模型配置声明三个结束编号：`154820`（`<|endoftext|>`，主 EOS）、`154827`（`<|user|>`）与 `154829`（`<|observation|>`），后两者默认并入 `stop_token_ids`，命中任一即停。示例请求 `R1` 在主线中教学约定为套完模板共 `4` 个编号 `p₀..p₃`；若用真实分词器编码单条用户提问「推理引擎怎么工作」（裸正文 `4` 个 token）并套默认最大推理强度模板，实得 **`16` 个 token**（`6` 个模板控制符 + `6` 个推理强度说明 + `4` 个正文，见下模板切分图）。在双机 DP2 入口，API Server 完成模板分词并按负载选入 `DP0` 后送交 `EngineCore`：

```wiki-diagram
file: token-split
```

完成模板拼接与分词后，请求经由 `node0` 的单前端入口按双机负载路由至 `DP0` 的 `EngineCore` 与本机 `8` 个 Worker，完整入口交接链见下图：

```wiki-diagram
file: token-entry-flow
```

**TP8 词表并行查表与不共享输出头。** `embed_tokens` 与 `lm_head` 均为 `[154880, 4096]` 且不共享权重（`tie_word_embeddings = false`），两者在两个 W8A8 量化描述中均标为 `FLOAT` 按 `BF16`（每数 `2 B`）加载。`154,880` 恰好同时被 `64`（补齐粒度）和 `8`（TP8 卡数）整除，零补空行，每张卡连续分担 `19,360` 行（卡 0 持 `0–19,359`，卡 7 持 `135,520–154,879`）：

$$M_{\text{card}} = \frac{154{,}880}{8} \times 4{,}096 \times 2\text{ B} = 158{,}597{,}120\text{ B} = 151.25\text{ MiB}$$

入口查表时每卡只查本段编号、其余行置零，经机内 `TP8` **All-Reduce**（组内 8 卡按位置求和，R1 的 `4` 行载荷 `32,768 B`）还原 `[4, 4096]`（注意关闭序列并行 SP 才走 All-Reduce；decode 步因 MTP 验证 `1+3` 位置仍查 `4` 行）。先用 4 枚示意编号 `p₀..p₃ = [8, 9, 312, 8]` 看清词表按编号直查矩阵行的基本动作：

```wiki-diagram
file: embedding-lookup
```

放回到双机 `TP8` 词表并行下，各卡仅持有 `19,360` 行（`151.25 MiB`）且只命中落在本卡区间的编号，再经一次机内 `All-Reduce` 合并出完整的 4 行向量：

```wiki-diagram
file: embedding-fig-vocab-parallel
```

出口打分时则走相反通信：第 `44` 层末尾将四条残差求平均折回一条 `[T, 4096]` 并经最终 RMSNorm，仅挑出要打分的行（R1 prefill 取末位 `1` 行、decode 取 `4` 行）送入 `lm_head`。因每个词整行权重都在同一张卡上，各卡直接算出 `19,360` 个完整词分，再经一次机内 `TP8` **All-Gather**（每卡交出本段、拼回完整词表）合出 `154,880` 维 logits（R1 prefill 为 `309,760 B`，decode `4` 行为 `1,239,040 B ≈ 1.18 MiB`；满载 `32` 条 decode 达 `128` 行约 `37.8 MiB`）。按单次读权重估算，R1 decode 每卡仅做 `0.63 GFLOP` 却要搬运 `151.25 MiB` 权重，理想**算术强度**（FLOP/B，每搬运 1 字节权重完成的浮点运算数）仅 **`4 FLOP/B`**。第 `45` 号 MTP 层在启动时直接复用主模型 `lm_head`，不重复占 `151.25 MiB`（故 `3121f187` 配方下 MTP 每卡语言权重子账约 `540.75 MiB` 不含该表）；双机默认未开 `lmhead_tensor_parallel_size` 与历史镜像开关 `enable_reduce_sample`。下图先看隐藏向量选行进入输出头到生成词表分数的端到端出口流：

```wiki-diagram
file: lm-head-flow
```

把这一步按 `TP8` 展开到 8 张卡上，就能看清为何入口查表走 `All-Reduce` 求和、出口打分却改走 `All-Gather` 拼接：

```wiki-diagram
file: lm-head-split
```

**8 卡各采一遍与 MTP 1+3 验证。** 拼齐分数后，本机 `8` 张卡（同设 `--seed 1024` 同步随机流，默认生成配置 `temperature = 1.0`、`top_p = 0.95`）各自转 `FP32` 并执行相同采样（R1 的 `3` 个验证行转 `FP32` 约 `1.77 MiB`），本地留结果紧接着做 MTP 贪心草拟以省去广播，仅由 `0` 号卡交回引擎。decode 的 `4` 行分数里，前 `3` 行依次验证 `3` 个草稿（greedy 要求完全一致；随机采样按目标概率 $p$ 接受，被拒则把该词概率置零从余下分布重抽），全过时用第 `4` 行多采 `1` 枚，故每步产出 `1–4` 个 token（额外 token 仍沿用本步起始 `min_tokens` 掩码）：

```wiki-diagram
file: sampling-flow
```

## mHC 四流残差与 Sinkhorn 混合：45 层异构主干如何稳定传递表示

**标准模型在层间只传一条 `4096` 维隐藏向量（hidden）；而 `GLM-5.3-Flash` 在 `45` 层主干层间同时维护 `4` 条并行残差流，称作 mHC（Manifold-Constrained Hyper-Connections，流形约束超连接）。** 进第 `0` 层时先把词嵌入得到的 `[T, 4096]` 复制成四份 `[T, 4, 4096]`（实现摊平为 `[T, 16384]`），每层含注意力与前馈两个子层、共做 `2` 次 mHC（主干合计 $45 \times 2 = 90$ 次），到第 `44` 层末尾再沿流维做**不带权重的直接求平均**收缩回 `[T, 4096]`；主干之外的第 `45` 层 MTP 不走 mHC，维持标准单条残差。

```wiki-diagram
file: layers-and-hidden-intuition
```

每个子层入口都按当前 token 的四条流现场算出 `24` 个系数（`4` 个经 sigmoid 压到 `(0,1)` 的入口权重、`4` 个经 `2 × sigmoid` 压到 `(0,2)` 的写回权重、`16` 个构成 `4×4` 混合矩阵）：先用入口权重把四条流加权压成 `1` 条 `4096` 维向量交给子层前 RMSNorm 与注意力/前馈计算，再把子层输出按写回权重展开加到经 `4×4` 混合后的旧四条流上（`4 → 1 → 4`）。注意这路上存在两种不同的 RMSNorm：mHC 入口用**不带可学习增益**的 RMSNorm 归一化 `16384` 维长向量（只为算 `24` 个系数，不改四条流本身），随后子层前再对合出的 `4096` 维向量做带增益 $\gamma$ 的标准 Pre-RMSNorm（$\varepsilon = 10^{-5}$，主干 `90` 个加末层 `1` 个）。

**为什么必须用 Sinkhorn 迭代？** 主干 `90` 次混合首尾串连，旁路信息会连乘 `90` 个 `4×4` 矩阵：若单次列和仅放大 `1.1` 倍，连乘 $1.1^{90} \approx 5{,}313$ 会迅速爆炸；若缩小至 `0.9` 倍，$0.9^{90} \approx 0.000076$ 会衰减归零。

```wiki-diagram
file: layers-and-hidden-fig-residual-vs-mhc
```

GLM 配置了 **`20` 轮 Sinkhorn-Knopp 迭代**：先对 `4×4` 原始混合系数按行 Softmax，再交替做「每行除以行和、每列除以列和」，使矩阵逼近非负且行列和均趋近 `1` 的**双随机矩阵**（两个双随机矩阵相乘仍为双随机矩阵，保证每条新流都是旧流的加权平均、总量近似守恒，虽不排除异号流相互抵消）：

```wiki-diagram
file: layers-sinkhorn
```

在普通 TP8（关闭 SP）下，四条残差流和 mHC 混合参数每卡各存完整一份、各算一遍，**mHC 本身不产生集合通信**；其每卡多花的算力与权重总账如下：

$$M_{\text{mHC,45L}} = 45 \times 2 \times 24 \times 16{,}384 \times 4\text{ B} = 45 \times 3.0\text{ MiB} = 135\text{ MiB}$$

| mHC 开销项（主干 `45` 层、主混合矩阵 `FP32`，SP 关闭） | 算式 | 结果与说明 |
| --- | --- | --- |
| 入口混合 / 出口写回次数 | $45 \times 2$ | 各 **`90` 次**（不含第 `45` 层单流 MTP） |
| Sinkhorn 迭代总轮数 | $90 \times 20$ | **`1,800` 轮** |
| 主混合矩阵权重（每卡一份） | $45 \times 3.0\text{ MiB}$ | **`135 MiB`**（另含 `24` 偏置与 `3` 缩放共 `9,720 B`） |
| 每 token 四流残差（`BF16`） | $4 \times 4{,}096 \times 2\text{ B}$ | **`32,768 B`**（单流为 `8,192 B`；R1 `4` 位置共 `128 KiB`） |

`45` 层主干层型交替排布为：第 `0–2` 层为「KDA + 稠密 MLP」（`3` 层），第 `3、7、11、…、43` 层为「稀疏 MLA + MoE」（`11` 层），其余 `31` 层为「KDA + MoE」；R1 沿整座主干的逐层流转见下图：

```wiki-diagram
file: layers-stack
```

## 限幅 SwiGLU 与前 3 层稠密前馈：gate 上界与 up 双侧限幅

**不同于标准 Qwen3 的无截断门控前馈，`GLM-5.3-Flash` 在前 `3` 层稠密 MLP 与后 `42` 层 MoE 专家内部统一采用限幅 SwiGLU（`swiglu_limit = 10`）：先截断输入，再算 $\text{SiLU}(\text{gate}') \odot \text{up}'$。** 具体规则为 `gate` 仅限上界不超过 `10`、`up` 两侧夹在 `[-10, 10]`：

$$\text{gate}' = \min(\text{gate},\; 10), \qquad \text{up}' = \text{clamp}(\text{up},\; -10,\; 10)$$

`gate` 无需限下界，因为 SiLU 在负半轴天然有界（极小值约 `-0.28`，如 $\text{SiLU}(-15) \approx -0.0000046$）；夹紧后中间值每维绝对值被压在约 `100` 以内（如 `gate=13, up=-12` 截断得 `-100`，不截断则为 `-156`）：

```wiki-diagram
file: gated-ffn
```

主干 `45` 层与第 `45` 层 MTP 的残差及归一化分工见下对照图：MTP 不走四流 mHC，但块外另有 `3` 次独立 RMSNorm（进块前词嵌入做 `enorm`、主干 hidden 经可选旋转后做 `hnorm` 再拼 `8192 → 4096` 投影，出块后补最终 RMSNorm）：

```wiki-diagram
file: mlp-residual-norm-flow
```

落到昇腾设备算子上，标准单流残差可以走融合 `npu_add_rms_norm`，而 GLM 四流 mHC 入口后改走独立 `npu_rms_norm`，同时限幅 SwiGLU 在前 3 层稠密前馈与共享专家分支也走了不同的融合路径：

```wiki-diagram
file: mlp-residual-norm-fig-swiglu-fusion
```

**前 3 层稠密 MLP 的 TP8 切分与权重账。** 第 `0–2` 层采用 `4096 → 12288 → 4096` 无偏置 SwiGLU。未分片单个 `up` 矩阵 `[4096, 12288]` 含 `50,331,648` 参数（BF16 `96 MiB` / INT8 `48 MiB`；R1 `4` 行约 **`2.01` 亿次乘加 / `4.03` 亿 FLOP**）。TP8 先列切 `gate/up`（每卡合并输出 `3072` 列，INT8 `12 MiB/层`）本地做限幅门控剩 `1536` 列，再行切 `down`（每卡 `[1536, 4096]`，INT8 `6 MiB/层`），末尾经 `TP8` All-Reduce 合齐（R1 单次 `32,768 B`），三层合计 `54 MiB/卡`。在场景 M 的 `DP0` 上，纯 decode（`48` 行）与混入 `6,000` token 长 prefill（`6,048` 行）对本卡 `12 MiB` 合并 `gate/up` 权重的理想算术强度分别是 **`96 FLOP/B`** 与 **`12,096 FLOP/B`**（相差 `126` 倍；R1 单请求 `4` 行仅 `8 FLOP/B`），整条前向调用链见下图：

```wiki-diagram
file: matmul-forward
```

## 42 层 MoE 稀疏专家：288 选 8 Sigmoid 偏置路由与共享专家

**第 `3–44` 层（共 `42` 层，及第 `45` 层 MTP）将稠密前馈替换为双支稀疏 MoE：每层含 `288` 个路由专家（routed experts，指可供路由网络挑选的全部专家集合，每个 `4096 → 2048 → 4096` 无偏置限幅 SwiGLU，单专家 `25,165,824` 参数）与 `1` 个所有 token 必经的同形状共享专家（shared expert）。** 单层 `288` 个路由专家共 `7,247,757,312` 参数，单个 token 仅激活其中 `8` 个（`201,326,592` 参数，约占路由参数的 **`2.8%`** = `8/288`）：

```wiki-diagram
file: glm-flash-moe
```

**Sigmoid 偏置选人 + 原分数归一化 × 2.5。** 与标准 Softmax 路由不同，GLM 路由器在 `FP32` 下对 `288` 个专家逐个算 `sigmoid` 原始分 $s_j$，仅在排序选人时加上训练固定下来的校正偏置 $b_j$（`e_score_correction_bias`，推理期不随批次更新，分组数与选组数均设为 `1`），随后回到**未加偏置的原分数 $s_j$** 归一化并乘整体缩放系数 $r = 2.5$（`routed_scaling_factor = 2.5`，故 `8` 项组合权重和约 `2.5` 而非 `1`），最后把路由加权和与共享专家输出直接相加。需要注意历史镜像 `db701c1f` 的一处原生回退数值陷阱（`experts_selector.py`）：融合路径按 `group_select_mode=1` 取组内前两名之和选组，而原生回退路径按组内最大值选组；且在回退的分组 / top-k 路径中 `routed_scaling_factor = 2.5` 会被误乘两次，令 8 项路由权重和暴涨至 **`6.25`** 而非 `2.5`，调试期切回原生路由不可直接当作融合路由的数值基线：

$$s_j = \text{sigmoid}(z_j), \qquad S = \text{TopK}_8(s_j + b_j), \qquad \alpha_j = 2.5 \cdot \frac{s_j}{\sum_{i \in S} s_i}$$

为了看清「选人加偏置、算权回原分」为何会改写入选名单却不扭曲权重比例，下面先用一个缩小的教学例子——单个 token「苹果」面对 `6` 个专家、选 `2` 个、缩放系数设为 `× 2`——走完六步手算：单看原始分数 $s$ 排前二的是专家 2（`0.88`）和专家 3（`0.82`），但加上偏置 $b$（专家 3 为 `-0.2`、专家 4 为 `+0.1`）后选人分数 $s+b$ 翻转为选中**专家 2 和专家 4**；随后回到未加偏置的原始分数 `s = [0.88, 0.73]` 除以和 `1.61` 再乘 `2`，得出组合权重 `[1.09, 0.91]`：

```wiki-diagram
file: moe-router-calc
```

把同一个「苹果」4 维示意向量放进双支架构里，路由分支按 `[1.09, 0.91]` 加权合出结果后，再与**不乘路由缩放**的共享专家输出逐维相加：

```wiki-diagram
file: moe-fig-router-shared-flow
```

将上述 6 选 2（`× 2`）流程放大到 `GLM-5.3-Flash` 的真实规模（`288` 选 `8`、`× 2.5` 加 `1` 个共享专家），每层对单个 token 的实际筛选与合流路径如下：

```wiki-diagram
file: moe-pick
```

**共享专家的 W8A8 融合算子与串行边界。** 路由专家按 `EP16` 摊给两台机器 `16` 张卡（每卡 `18` 个）；在 SP 关闭基线下，共享专家按机内 `TP8` 合切，且**不调用前 `3` 层稠密 MLP 因注册名失配回退逐元素的激活模块**，而是直接取两份 INT8 权重与缩放系数走融合算子（动态量化 → 量化矩阵乘 → 融合反量化/限幅 SwiGLU/再量化 → 降维量化矩阵乘）。官方教程默认未开启多流重叠开关与 **EPLB**（Expert Parallel Load Balancing，运行期动态专家负载均衡），因此共享专家与路由专家串行执行，且 `42` 层静态偏置下的热点不均会逐层累加：

```wiki-diagram
file: moe-branches
```

## 按层 W8A8 混合精度量化与双口径显存权重账

**W8A8（权重与激活均采用 8 位整数 INT8 动态量化：权重离线存 INT8 配逐输出通道缩放系数，激活前向按 token 动态量化，乘完还原 BF16）并非全模型一刀切，而是由「建层是否接 `quant_config`」与「`quant_model_description.json` 逐层查表」共同决定。** 标为 `FLOAT` 的层只代表不量化（按加载精度 `BF16` 运行），不是强制 `FP32`：

| 精度与判定依据 | 覆盖模块 | 两版公开 W8A8 快照（`9e55cbc8` vs `3121f187`）差异 |
| --- | --- | --- |
| **INT8（`W8A8_DYNAMIC`）** | 前 `3` 层稠密 MLP（`gate/up/down`）；`42` 层 MoE 路由专家与共享专家；`3121f187` 新增主干 `11` 层 + MTP `1` 层稀疏 MLA 的 Q 压缩、KV 压缩、Q 展开与输出投影 | `9e55cbc8` 将稀疏 MLA 上述四组投影标为 `FLOAT`，`3121f187` 改为 `W8A8_DYNAMIC` |
| **代码写死不量化（`BF16`）** | `34` 层 KDA 全部九个投影与短卷积；索引器 K 与打分投影；`embed_tokens`；视觉塔 `visual` | 与描述文件无关，绝不走量化实现 |
| **接配置但标 `FLOAT`（`BF16`）** | `lm_head`；稀疏 MLA 的 `kv_b_proj`（吸收后展开矩阵）；索引器 Q 投影 | 两版快照均保持 `FLOAT`（按 `BF16` 加载） |
| **显式高精度（`FP32`）** | 路由器打分矩阵 `GateLinear`；mHC 混合参数；KDA 的 `A_log` 与 `dt_bias` | 全程保留 `FP32` 防数值失真 |

在 EP16（每卡 `18` 个路由专家、宽 `4096`）下，`42` 层路由专家 INT8 主体每层每卡 **`432.0 MiB`**，合计 **`17.72 GiB`**（`w13`/`w2` 缩放与偏移加 FP32 副本每层仅 `864.0 KiB`，约占 `0.2%`）。此外，开启 W8A8 后 EP MC2 派发传入 `quant_mode = 2`（INT8 激活 + FP32 `dynamic_scale`），单 `(token, 专家)` 载荷从 `8,192 B` 压至 **`4,100 B`**（约 `50.05%`），返程 combine 默认保持 BF16。

**双口径权重账与预算余量。** 核对单卡 `64 GiB` 显存（`gpu-memory-utilization = 0.85`、余量 `9.6 GiB`、激活与非 PyTorch 占 `3.4 GiB`）时，必须区分三笔口径：① `3121f187` 配方语言权重子账约 **`20.58 GiB`**（旧 `9e55cbc8` 配方约 **`20.81 GiB`**），均未扣除视觉塔、MTP 旋转矩阵与量化辅助张量（注意两份公开描述文件仅记录每层采用的精度，无法据此还原离线校准样本集或 AWQ/GPTQ/SmoothQuant 配方）；② 按 `21 GiB` 假设权重计余下 **`30.00 GiB`、`3,855` 块**；仅代入语言权重子账余下约 **`30.42 GiB`、`3,908` 块**；③ 固定实现先切 KV 再录图，且索引器在首次实际执行时才建 **`54 MiB/卡`** FP32 副本，均从预算外余量支付。上述静态内存推导不等于实机评测已完成，且该配方未开启 KV cache 量化；验收新量化包须沿五步闭环：固化描述文件与 CANN 版本 → 抽查转置与 **NZ 布局**（昇腾 Fractal_NZ 分形块排布）→ 逐层比对中间张量与任务精度 → 分账核显存与长上下文吞吐 → 单变量排查回归。

```wiki-diagram
file: device-memory-fig-glm-twin-accounts
```

## 结构化输出与异步 MTP 位掩码边界

在双机 GLM-5.3-Flash 上启用 JSON Schema 等结构化输出约束（**XGrammar** 后端，即将文法预编译为词表位掩码的状态机引擎，默认在 EngineCore 主线程串行填表，因 `max-num-seqs = 32 <= 128` 且开启 MTP 不建并行填表池）时，叠加 MTP、异步调度与思考模板会产生四道关键边界：

1. **MTP `1+3` 四行位掩码网格**：R1 每个 decode 步含 `1` 个确定词与 `3` 个草稿，EngineCore 趁前向在 NPU 计算时临时接受草稿逐位填满 `4` 行 bitmask，填完立刻回滚这 `3` 步临时推进，等真实采样结果返回再正式推进；异步路径下被文法截断的非法草稿填 `-1` 占位，遇到首个 `-1` 后该行按当前状态填、后续行全填 `1`（不设限）：

```wiki-diagram
file: structured-output-fig-mtp-bitmask-grid
```

2. **历史镜像的整张 logits 往返（`113.4 MiB/卡/步`）**：在 `db701c1f` 中，应用 bitmask 会把整张 logits（不是只搬受约束请求那几行）拷回 CPU 转 FP32 屏蔽非法词为 $-\infty$ 再拷回 NPU，且 `8` 张卡各搬一遍。满载 `32` 条 decode（`128 × 154880`）单步双向搬运量高达：

$$V_{\text{roundtrip}} = \underbrace{128 \times 154{,}880 \times 2\text{ B}}_{\approx 37.8\text{ MiB (BF16)}} + \underbrace{128 \times 154{,}880 \times 4\text{ B}}_{\approx 75.6\text{ MiB (FP32)}} \approx 113.4\text{ MiB / 卡 / 步}$$

3. **思考阶段与解析器配置**：GLM 模板在末尾自动追加 `<think>` 且不支持关闭思考。官方双机原命令未配 reasoning parser，导致从第 `1` 个输出 token 起就按 JSON schema 约束，模型写不出自由思考段；需加配 `--reasoning-parser glm45`（且不设 `include_reasoning=false`）才在思考段填全 `1` 放行。另注意旧 `glm47` 工具解析器对 `required` 函数调用走 XML 文本提取，能解析出工具调用不代表参数经过了严格 schema 约束。
4. **异步整批采样等待与三结束符对齐**：双机默认开启异步调度，只要同批有一条受约束请求依赖上步未确认占位 token，EngineCore 虽仍提前派发本步前向，但会推迟**整批**填表与采样调用直到上步返回。同时，旧 `0fc695fc` 未把请求的额外停止符（`154827` `<|user|>`、`154829` `<|observation|>`）传给 XGrammar matcher，允许任意字符串的字段可能选出这两枚词而触发引擎提前截断未闭合 JSON。

**在 `v0.34.0` 上重新核算这一步。** 二代模型运行器（MRV2）拿到语法掩码且有待采样行时，在 NPU 上用 Triton 原地修改 logits。整张词表往返的 `113.4 MiB` 只属于历史镜像。现在仍要生成并传递掩码，也仍要等依赖的候选确认。上游将请求的完整停止集交给 XGrammar，解析器还要按模板区分思考内容和最终回答。

## 生产边界与防坑速查表

排查 `GLM-5.3-Flash` 的四流残差、限幅前馈、W8A8 量化与结构化输出时，重点守住以下工程红线（统一物理块池与 MTP 验稿回退边界见[分册三](glm-5-3-flash-kv-and-mtp.md)）：

| 场景 / 常见坑点 | 历史绑定基线（`db701c1f`） | `v0.34.0` 社区演进（`glm5next`） | 工程处置要点 |
| --- | --- | --- | --- |
| **误把 `16384` 当子层宽度或以为 mHC 需跨卡通信** | 四流仅在旁路拼为 `16384`；SP 关闭时每卡各存 `135 MiB` 完整参数、零集合通信 | `hc_post_pre` 合并上段写回与本段入口，C++ 新增 `npu_hc_pre_v3` | 开启 SP 或 PP 时四流会切分或跨段传递，不可套用零通信口径 |
| **误以为 `swiglu_limit=10` 限制 MLP 输出在 `±10`** | 仅在 SiLU 前限 `gate <= 10`、`up in [-10, 10]`；稠密 MLP 限幅退回逐元素、共享专家走融合算子 | `Glm5NextMLP` 统一经 `SiluAndMulWithClamp` 执行限幅 | 中间乘积绝对值上限约 `100`，`down` 输出不受 `10` 限制 |
| **混淆 W8A8 两版快照与双口径显存账** | `9e55cbc8`（`20.81 GiB`）MLA 浮点；`3121f187`（`20.58 GiB`）MLA 量化；均未含视觉塔与 `54 MiB` 索引器延迟副本 | 延续 `AscendModelSlimConfig` 逐层查表，KDA 输出投影单独接收量化配置 | 部署前务必核对 `quant_model_description.json` 哈希，严禁把 `20.58 GiB` 当全卡实占 |
| **结构化输出慢或思考段被约束** | 整张 logits 往返 `113.4 MiB/卡/步`；未配思考解析器时从首词受限，旧 XGrammar 漏传两个停止符 | MRV2 原地应用掩码，XGrammar 接收完整停止集 | 分开核对解析器、掩码等待和设备采样耗时 |

## 对照源码

本分册正文账本严格钉住例外 B 历史双机案例（`vllm@0fc695fc` + `vllm-ascend@db701c1f` + 模型配置 `690b7052` + 官方双机教程 `0576b647` + ModelSlim 描述 `3121f187` / `9e55cbc8`）[S1][S2][S3][S4]：

- **mHC 四流残差、限幅 SwiGLU 与 MoE 路由**：前 `3` 层稠密 MLP 的 `SiluAndMulWithClamp(swiglu_limit=10)`、后 `42` 层 MoE `288` 选 `8` 与 `routed_scaling_factor = 2.5`、共享专家融合路径及 mHC `hc_attn_*`/`hc_ffn_*` 四流残差（`npu_hc_pre_v2` / `npu_hc_post`、末层无权重平均）见 `glm5_next.py`[C5][C6]；MTP 单流残差、共享 `lm_head` 与 `enorm/hnorm` 见 `glm5_next_mtp.py`[C7]；Sigmoid 偏置选人与原分数归一化缩放见 `experts_selector.py`[C8]。
- **W8A8 混合精度与结构化输出**：`AscendModelSlimConfig` 逐层查表、融合模块分片一致性校验与 `VocabParallelEmbedding` 回退见 `modelslim_config.py`[C9]；`AscendW8A8DynamicLinearMethod` 与 `w13/w2` 布局转置见 `w8a8_dynamic.py`[C10]；上游位掩码工具与旧停止集边界见 `structured_output/utils.py`[C11]。
- **`v0.34.0` 的执行路径**：`Glm5NextMLP` 与 `Glm5NextMoE` 见 [C12]，`npu_hc_post`、`npu_hc_pre_v2` 和 `npu_hc_pre_v3` 的注册见 [C13]。`hc_post_pre` 串联写回与下一次混合，不能据此推断只发射一个核。原地掩码、Triton 替换、停止集与 mHC 调用见来源 14–18。
- **推导与待核边界**：`151.25 MiB` 词表分片、`135 MiB` mHC 权重、`4` FLOP/B 输出头算术强度、`96` vs `12,096` 次/B 复用对比、`17.72 GiB` 路由专家主体与 `113.4 MiB/卡/步` bitmask 往返量均由模型配置与源码规则静态推出[D]；`R1` 的 `4` token 与 Sinkhorn / MoE 6 选 2 演示数为教学设定[A]。待核：A2 实机上 mHC 1,800 轮 Sinkhorn 耗时、V1 bitmask 双向拷贝实测占比以及关闭自由思考段对任务精度的定量影响尚缺现场实测[I]。
