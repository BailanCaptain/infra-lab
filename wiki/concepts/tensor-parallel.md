---
id: tensor-parallel
title: Tensor Parallel：一台机器的 8 张卡怎样合算一层
type: feature
legacyAnchors:
  放到-glm-双机一个-token-走过一层: 选择张量并行度前要核对什么
  异构旗舰对照glm-双机-tp8-分工: 选择张量并行度前要核对什么
  双机-16-卡混合层对照tp8-在-kda稀疏-mla-与-moe-中怎样分工: 选择张量并行度前要核对什么
  常见误解: 形状相同为什么数值还不完整
  生产边界与防坑速查表: 选择张量并行度前要核对什么
  先过-attention各算自己的头再合回-hidden: attention每张卡拿几个完整的头
  再过稠密-mlp本地升维和门控降维后再合齐: 落到标准部署qwen3-8b-的-tp2-与-qwen3-30b-a3b-的-kv-复制拐点
  词表入口求和出口拼接: 词表查表后相加打分后拼接
  稀疏-mla头投影切开压缩历史逐卡复制: 特殊注意力的切分边界gqa-复制mla-潜向量与线性注意力
  kda状态跟着头一起切: 特殊注意力的切分边界gqa-复制mla-潜向量与线性注意力
  稠密-mlp-与共享专家每卡各留一段通道: 落到标准部署qwen3-8b-的-tp2-与-qwen3-30b-a3b-的-kv-复制拐点
  先区分哪些权重归-tp哪些已经由-ep-分走: 落到标准部署qwen3-8b-的-tp2-与-qwen3-30b-a3b-的-kv-复制拐点
  加载权重之外每卡还会创建同样大的运行时副本: 选择张量并行度前要核对什么
  固定卡数比较-tp4tp8tp16只缩小可切部分: 选择张量并行度前要核对什么
summary: >-
  张量并行让多张卡共同计算同一层。沿哪个方向切权重，决定了各卡算出的结果能直接拼接，还是要逐项相加。
aliases:
  - 张量并行
  - Tensor Parallel
  - TP
  - tensor_parallel_size
  - '--tensor-parallel-size'
  - tensor-parallel-size
  - ColumnParallelLinear
  - RowParallelLinear
  - 列并行
  - 行并行
  - QKVParallelLinear
  - MergedColumnParallelLinear
  - VocabParallelEmbedding
  - tp_rank
  - 负扩展
chapters:
  - '04'
order: 10
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L146-L156'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L1222-L1227'
  - 'vllm@62d4bc3c:vllm/config/model.py#L1565-L1608'
  - 'vllm@62d4bc3c:vllm/config/model.py#L1683-L1704'
  - 'vllm@62d4bc3c:vllm/distributed/parallel_state.py#L2085-L2116'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/linear.py#L439-L480'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/linear.py#L1110-L1125'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/linear.py#L1686-L1745'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/linear.py#L1840-L1857'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/logits_processor.py#L122-L140'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/linear.py#L112-L138'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/linear_op.py#L453-L505'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2009-L2017'
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L372-L437
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L1164-L1610
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/linear_op.py#L174-L200'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L845-L901'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: matmul-and-weights
    kind: builds-on
    note: column 和 row 分别切矩阵乘的输出维和输入维
  - to: gqa
    kind: builds-on
    note: 查询头与 KV 头分组后，TP 大于 KV 头数时按副本数跨卡复制
  - to: mla
    kind: builds-on
    note: MLA 的共享潜向量解释了为什么未开 DCP 时 KV cache 在 TP 内复制
  - to: linear-attention
    kind: builds-on
    note: 线性注意力各头的递归状态随头切分，更新规则见该页
  - to: collective-communication
    kind: builds-on
    note: All-Reduce 求和与 All-Gather 拼接决定分片怎样合并
contradicts: []
updated: '2026-12-28'
origin: gap
rawSources:
  - >-
    raw/sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md
---

## 一张卡算不动一层时怎么办

把一张权重矩阵分给两张卡，每张卡都可以独立做一次矩阵乘。两张卡算出的数是答案的左右两半，还是同一个答案里各自的贡献？这决定了下一步要怎样通信。

先说它切的是什么。模型每一层的主要计算是矩阵乘 $Y = X \cdot W$：$X$ 的每一行是一个 [token](token.md)（分词后的一小段文本）此刻的向量；$W$ 是训练好、推理时只读的权重表，形状写作 `[输入维, 输出维]`；$Y$ 里的每个数，都是 $X$ 的一行和 $W$ 的一列对应位置相乘、再全部相加得到的。一个输出数怎样一步步算出来，见[矩阵乘和权重](matmul-and-weights.md#输出里的一个数是怎么算出来的)的演算。全页的图和正文都用这种数学方向：**按列切就是沿输出维切，按行切就是沿输入维切**；源码里权重按转置存放，留在文末「对照源码」核对。

一次矩阵乘本来就能拆成很多份小活。输出的一行有几个数，就有几道互不相干的算式；每道算式又是一串乘积相加。所以把 $W$ 分给两张卡，有两种自然的分工：

- **按输出分**：卡 0 负责输出的前一半数，卡 1 负责后一半。每张卡只要 $W$ 里对应的那几列，算出来的数各自都是最终值，只是每张卡只有一半，最后**拼起来**。这叫按列切。
- **按加数分**：每道算式的那串乘积，卡 0 做前一半，卡 1 做后一半，各自先加出一个小计。每张卡只要 $W$ 的一半行，但手里的每个数都只是小计，最后要把两张卡的小计**加起来**。这叫按行切。

两种分工都让每张卡只存一半权重、只做一半乘法，区别在算完以后是拼还是加。模型里这两种切法成对使用：先按列切，再按行切，中间的激活函数（夹在两次矩阵乘之间、对每个数单独做一次非线性变换的运算，后面细讲）留在本卡算，一对矩阵只在末尾通信一次。下面先用具体的数把两种切法各算一遍，再看为什么要这样配对。

**为什么要切？一是放不下，二是希望分摊计算和读权重的工作。** 在权重常驻设备显存的示意中，一张卡的显存是 `32 GB`，模型权重一共 `48 GB`，一张卡装不下；若所画权重都可均分，切给两张卡，每张只存 `24 GB`，还能腾出地方放计算的中间结果和历史缓存。对选中的稠密矩阵，在相同输入工作量、权重各读取一次的理想预算下，每卡负责的权重字节和矩阵乘工作量都减半；一次只算几行时，这提供了分摊权重读取的机会（见[矩阵乘和权重](matmul-and-weights.md#同一片权重为什么能处理多行输入)）。实际 **HBM**（High Bandwidth Memory，芯片旁的高带宽显存）读取量还取决于缓存命中、分块复用和重复读取，整层耗时还包含通信与等待；容量减半不能直接推出读写时间减半或请求一定更快。

**切开的只是能切的部分。** 只有被切开的矩阵才缩到每卡 $1/N$（$N$ 是一起切的卡数）；有些小矩阵或压缩潜向量每张卡仍各留一整份，这叫 replicated（复制），不会因为 TP 变小。所以多卡 TP 不等于每张卡的显存用量严格除以 $N$。

**代价是通信和等待。** 每张卡手里只有结果的一部分，算到需要完整结果的地方，就得停下来和其他卡交换数据，等齐了再往下算。这笔代价有多大，见[切开以后要付的代价](#切开以后要付的代价)。

## 两种切法各算一遍：拼起来，还是加起来？

用一个最小的例子（数为示意，算式是真的）。输入 $x$ 只有 1 行 2 个数：$x = [1, 2]$。权重 $W_1$ 有 2 行 4 列，第 1 行是 $[1, 3, -1, 2]$，第 2 行是 $[2, -1, 2, -2]$。一张卡自己算时，输出的 4 个数各是 $x$ 和 $W_1$ 一列的点积：第 1 个数 $1\times 1 + 2\times 2 = 5$，第 2 个数 $1\times 3 + 2\times(-1) = 1$，第 3 个数 $1\times(-1) + 2\times 2 = 3$，第 4 个数 $1\times 2 + 2\times(-2) = -2$，所以 $x \cdot W_1 = [5, 1, 3, -2]$。下面把同一个乘法交给两张卡，各用一种切法：

```wiki-diagram
file: tensor-parallel-two-splits
```

**按列切：每张卡算出几个完整的数。** 卡 0 拿 $W_1$ 的第 1、2 列，卡 1 拿第 3、4 列，两张卡都拿到完整的 $x$。卡 0 算出 $[5, 1]$，卡 1 算出 $[3, -2]$，和单卡算的一模一样：一列的点积要用的两个输入数和两个权重，都在同一张卡上。每张卡缺的只是形状，4 个数里只有 2 个。**数值完整，形状不全。** 如果下一步要在一张卡上用整行，就把两段按卡号拼起来，这个通信操作叫 [All-Gather](collective-communication.md#all-gather)（全收集：每张卡把自己那段发给其他卡，大家都收齐整份，中间不做加法）。

**按行切：每张卡算出一份部分和。** 卡 0 拿 $W_1$ 的第 1 行，卡 1 拿第 2 行。权重的行和输入的数一一配对，所以卡 0 只用 $x$ 的第 1 个数 `1`，卡 1 只用第 2 个数 `2`：卡 0 算出 $1 \times [1, 3, -1, 2] = [1, 3, -1, 2]$，卡 1 算出 $2 \times [2, -1, 2, -2] = [4, -2, 4, -4]$。每张卡都有 4 个数，形状和最终结果一样，但每个数只有那道算式的一半：第 1 个数本应是 $1\times 1 + 2\times 2$，卡 0 只有 $1\times 1 = 1$，卡 1 只有 $2\times 2 = 4$。只加了一部分项的结果叫**部分和**。**形状完整，数值只是部分和。** 两张卡把对应位置相加才得到真值；让每张卡都拿到这个和的通信操作叫 [All-Reduce](collective-communication.md#all-reduce)（全归约：各卡对应位置相加并把结果写回每张卡），它每一步怎样收发数据，见集合通信那一页的演示。用分块矩阵写成一行代数恒等式就是：

$$x W_1 = \bigl[\,x W_{1,(:,0:2)},\; x W_{1,(:,2:4)}\,\bigr]_{\text{All-Gather}} = x_1 W_{1,(0,:)} + x_2 W_{1,(1,:)}\;\text{（All-Reduce 求和）}$$

| 切法（同一个 $x \cdot W_1$，数为示意） | 卡 0 本卡计算 | 卡 1 本卡计算 | 跨卡合并方式与还原结果 |
| --- | --- | --- | --- |
| **按列切**（沿输出维切） | 第 1、2 列：$[1\times 1 + 2\times 2,\; 1\times 3 + 2\times(-1)] = [5, 1]$ | 第 3、4 列：$[1\times(-1) + 2\times 2,\; 1\times 2 + 2\times(-2)] = [3, -2]$ | **All-Gather 拼接**：$[5, 1]$ 接 $[3, -2] = [5, 1, 3, -2]$（每段本身就是真值） |
| **按行切**（沿输入维切） | 第 1 行配 $x$ 的 $1$：$1 \times [1, 3, -1, 2] = [1, 3, -1, 2]$ | 第 2 行配 $x$ 的 $2$：$2 \times [2, -1, 2, -2] = [4, -2, 4, -4]$ | **All-Reduce 相加**：$[1+4,\; 3-2,\; -1+4,\; 2-4] = [5, 1, 3, -2]$（少加一张卡就错） |

**一张卡手里的结果能不能直接往下用，就看这两条。** 按列切的数每个都对，只是不全，后面的计算只要用得上这几个数，就能直接接着算，不必等别人。按行切的数形状齐全，却每个都还差别的卡那一份，不能直接用，也不能拿本卡的数乘卡数来凑：卡 0 的第 1 个数是 `1`，乘 `2` 得 `2`，真值却是 `5`。

**如果输出还带偏置，偏置也只能计入一次。** 偏置（`bias`）是矩阵乘之后额外加在输出上的一条向量。两张卡的部分和记作 $P_0$、$P_1$，正确输出是 $P_0 + P_1 + b$；若两张卡各自在部分和里加上完整偏置 $b$，再做求和，就会得到 $P_0 + P_1 + 2b$，多加了一份偏置。

按列切叫 **column parallel**，按行切叫 **row parallel**。前者分的是输出通道，后者分的是输入通道；通道就是向量里的一段维度，比如上面 4 个输出数里的第 1、2 个。真实模型里 $X$ 不止 1 行，而是这一步的一批 token；普通 TP 切的是权重，不是 token 行，所以每张卡都要处理全部行，每一行只算自己那片权重负责的部分。

## 为什么总是先列切、再行切？

一层里最大的一块计算是 **MLP**（前馈网络，对每个 token 的向量各算各的）：它先用 $W_1$ 把宽度撑大，过一个激活函数，再用 $W_2$ 缩回原来的宽度，写成 $Y = \varphi(X \cdot W_1) \cdot W_2$（结构见 [MLP、残差和归一化](mlp-residual-norm.md)）。激活函数 $\varphi$ 对每个数单独做一次非线性变换；示意里用最简单的 ReLU（负数变 `0`，正数不变）。现代主流模型常用的 SwiGLU 以 SiLU 门控激活为基础，只依赖同一通道的本地数值，同样非线性，下面的配对结论完全一致。

接着上一节的例子，再给一张 $W_2$（4 行 2 列，数为示意）：第 1 行 $[1, 0]$，第 2 行 $[2, 1]$，第 3 行 $[1, 1]$，第 4 行 $[1, 2]$。一张卡自己算：激活后 $\varphi([5, 1, 3, -2]) = [5, 1, 3, 0]$，再乘 $W_2$，得 $5\times[1, 0] + 1\times[2, 1] + 3\times[1, 1] + 0\times[1, 2] = [10, 4]$。换成两张卡，$W_1$ 按列切、$W_2$ 按行切：

```wiki-diagram
file: tensor-parallel-pair-calc
```

**① $W_1$ 按列切，不用通信。** 两张卡都拿完整的 $x$，卡 0 算出 $[5, 1]$，卡 1 算出 $[3, -2]$，都是真值。

**② 激活在本卡算，不用通信。** $\varphi$ 逐个数单独算，只需要这个数本身。卡 0 的 $[5, 1]$ 不变；卡 1 的 $[3, -2]$ 变成 $[3, 0]$。

**③ $W_2$ 按行切，正好接住本卡手上那几个数，也不用通信。** 卡 0 手里是激活结果的第 1、2 个数，就拿 $W_2$ 的第 1、2 行：$5\times[1, 0] + 1\times[2, 1] = [7, 1]$。卡 1 手里是第 3、4 个数，就拿第 3、4 行：$3\times[1, 1] + 0\times[1, 2] = [3, 3]$。两份都是形状完整的部分和。

**④ 末尾一次 All-Reduce。** $[7, 1] + [3, 3] = [10, 4]$，和单卡结果一样，两张卡都拿到它。把 $N$ 张卡的成对切分合写成一行公式就是：

$$Y = \varphi(X W_1) W_2 = \sum_{r=0}^{N-1} \varphi\!\bigl(X W_{1,r}^{\text{col}}\bigr) W_{2,r}^{\text{row}}$$

| 走读路径（数为示意） | ① 列切输出 | ② 本卡激活 $\varphi$（ReLU） | ③ 行切部分和（乘 $W_2$ 对应行） | ④ 末尾 All-Reduce 相加 |
| --- | --- | --- | --- | --- |
| **单卡对照** | $[5, 1, 3, -2]$ | $[5, 1, 3, 0]$ | $5[1,0] + 1[2,1] + 3[1,1] + 0[1,2]$ | **$[10, 4]$** |
| **卡 0**（前两通道） | $[5, 1]$ | $\varphi([5, 1]) = [5, 1]$ | $5\times[1, 0] + 1\times[2, 1] = [7, 1]$ | 与卡 1 相加：$[7, 1] + [3, 3] =$ **$[10, 4]$** |
| **卡 1**（后两通道） | $[3, -2]$ | $\varphi([3, -2]) = [3, 0]$ | $3\times[1, 1] + 0\times[1, 2] = [3, 3]$ | 同上（整对矩阵只在末尾通信一次） |

**列切的输出正好是行切需要的输入，所以中间一次通信都不用。** $W_1$ 按列切之后，如果下一步要的是整行，就得先 All-Gather 拼齐；这里省掉这次拼接，靠的正是紧接着的 $W_2$ 按行切：它只要本卡那几个数。激活函数逐个数计算，本卡就能做完，也不打断这条链。推广开说，只要夹在两个矩阵中间的计算能在各自的通道内完成，这种配对就成立。**一对矩阵只在末尾通信一次。**

**反过来先按行切，就要多通信一次。** 线性函数满足 $f(a + b) = f(a) + f(b)$，先加后算和先算后加结果一样；激活函数没有这个性质。若 $W_1$ 按行切，每张卡拿到的是部分和：卡 0 是 $[1, 3, -1, 2]$，卡 1 是 $[4, -2, 4, -4]$。看第 4 个数：真值是 $2 + (-4) = -2$，$\varphi(-2) = 0$；若两张卡各自先激活再相加，得 $\varphi(2) + \varphi(-4) = 2 + 0 = 2$，错了。换成 SiLU 也一样：$\text{SiLU}(2) + \text{SiLU}(-4) \approx 1.69$，而 $\text{SiLU}(-2) \approx -0.24$。所以必须先做一次 All-Reduce 把数值合齐再激活，这一对矩阵就多了一次激活前的通信。先按列切拿到数值完整的几列，激活就能在本地做，再接行切，一对矩阵只在末尾通信一次。

卡多了也一样。下图把同一对矩阵画成 $N$ 张卡：每张卡拿同一份 $X$，拿第一个矩阵的一条竖条（几列）和第二个矩阵对应的一条横条（几行），中间的激活在本卡做，末尾一次 All-Reduce，每张卡都得到完整的 $Y$。

```wiki-diagram
file: tensor-parallel-intuition
```

## attention 和词表也照这两种切法

### attention：每张卡拿几个完整的头

attention（注意力）让每个位置按相关程度，从前文各个位置取信息，怎么算见 [attention](attention-qkv.md)。它的输入先乘三个投影矩阵，得到 `q`（query，用来查询）、`k`（key，供查询匹配）和 `v`（value，要取走的内容）。多头（multi-head）attention 把这些向量按维度分成若干组，每组叫一个头（head）；每个头各做一遍 attention，彼此不交换数据。最后把各头的结果并排接起来，乘一个输出投影矩阵，回到原来的宽度。

这和 MLP 是同一个套路，只是中间那段本地计算从激活函数换成了每个头自己的 attention：

- **q、k、v 投影按列切，按头分**：每张卡拿走整数个头对应的那几列，算出的是这几个头完整的 `q`、`k`、`v`。
- **每个头的 attention 在本卡算完**：一个头只用自己的 `q`、`k`、`v`，用不到别的卡上的头，所以不用通信。
- **输出投影按行切**：每张卡只拿自己那几个头对应的几行，算出一份形状完整的部分和，最后一次 All-Reduce，和 MLP 例子里的第 ③④ 步完全同理。

示意：hidden（层与层之间传递的隐藏向量）宽 `8`，`4` 个头、每头 `2` 维，交给 `2` 张卡。q 投影是 `[8, 8]`：卡 0 拿第 `1–4` 列（头 1、头 2），卡 1 拿第 `5–8` 列（头 3、头 4），k、v 投影同样切。每张卡用完整的 `8` 维输入算出自己 `2` 个头，在本卡做完 attention，得到 `2 × 2 = 4` 个数；输出投影也是 `[8, 8]`，卡 0 拿第 `1–4` 行，卡 1 拿第 `5–8` 行，各乘出 `8` 个数的部分和，最后做一次 All-Reduce。

**查询头数必须能被卡数整除**：`4` 个头分 `2` 张卡正好，分 `3` 张卡就分不匀，vLLM 启动时会直接报错（见[会报什么错](#会报什么错)）。

### 词表：查表后相加，打分后拼接

模型的入口和出口也各有一张大表。入口的 embedding（词嵌入）表每行是一个词的向量，形状是 `[词表大小, hidden]`，按 token 编号查出一行，就是这个 token 的初始向量。出口的 `lm_head`（词表输出投影）把最后的 hidden 向量乘成每个词的打分，形状是 `[hidden, 词表大小]`；这些打分叫 logits，采样从里面挑出下一个 token。词表常有十几万个词，这两张表都很大，TP 把它们都沿词表那一维切，每张卡负责一段连续的词编号。

示意：词表 `8` 个词，hidden 宽 `2`，两张卡；卡 0 管词 `0–3`，卡 1 管词 `4–7`。

- **入口：查表后相加。** token 编号 `5` 只在卡 1 的那段表里。卡 1 查出编号 `5` 那一行，比如 $[3, -1]$；卡 0 没有这一行，就交出 $[0, 0]$。一次 All-Reduce：$[0, 0] + [3, -1] = [3, -1]$，两张卡都拿到这个 token 的完整向量。查表相当于拿一个只在编号 `5` 的位置是 `1`、其余都是 `0` 的向量去乘整张表；沿词表切，切的正是这次乘法的输入维，也就是按行切，所以合并用加。
- **出口：打分后拼接。** 每张卡用同一个完整的 hidden 向量，只给自己那 `4` 个词打分，这 `4` 个分数已经是真值，相当于按列切。两张卡的分数按词编号拼起来，才是 `8` 个词的完整打分表，用 All-Gather（或只收到一张卡上的 Gather）完成。

### 特殊注意力的切分边界：GQA 复制、MLA 潜向量与线性注意力

并不是所有注意力层的历史缓存都会随着 TP 扩大线性减半。以下三类主流注意力架构在 TP 下的状态分片规则各不相同：

```wiki-diagram
file: tp-fig-kv-replication
```

- **分组查询注意力（[GQA](gqa.md#张量并行时kv-头不够分就要复制)）的整除与 KV 头触底复制**：GQA 要求总查询头数被 `TP` 整除（`n_q % TP == 0`），且 KV 头数须满足分段整除约束——当 `TP <= n_kv` 时要求 `n_kv % TP == 0`，KV 头按卡等分、每卡缓存同步缩小；当 `TP > n_kv` 时要求 `TP % n_kv == 0`，每张卡保底驻留 `1` 个完整 KV 头、每 `num_kv_head_replicas = TP // n_kv` 张卡复制同一份 KV。此后继续放大 TP，单卡 [KV cache](kv-cache.md)（注意力历史键值缓存）容量不再减半，全组总 KV 占用反而倍增。
- **多头潜在注意力（[MLA](mla.md)）的共享潜向量逐卡复制**：MLA 把所有头共用的历史压成低维潜向量（例如 `kv_lora_rank = 512`，配置口径记为 `num_kv_heads = 1`）。虽然头展开矩阵与输出投影依然按 TP 切分，但本卡每个查询头都要读取完整的潜向量；因此在未开启解码上下文并行（[DCP](context-parallel.md)，沿序列维度切分历史）时，组内每张卡都保存一整份 `512` 维潜向量，TP 不会压低单卡 MLA 主缓存。
- **线性注意力（[KDA / GDN](linear-attention.md)，核增量注意力 / 门控增量网络）与 MoE 共享专家**：线性注意力的固定形状递归状态与短卷积通道跟着注意力头一起按 TP 切分，每卡只保存与更新自己那几个头的状态，但低秩门控的第一段输入投影通常保持每卡复制。在 [MoE（混合专家）](moe.md)层中，路由专家一般交由[专家并行（EP）](expert-parallel.md)按整位专家分布到各卡，而所有 token 必经的共享专家默认仍沿用 TP 的「先列切、后行切」分片（在 `v0.34.0` 中共享专家切分与[序列并行（SP）](sequence-parallel.md)解耦，仅在开启共享专家数据并行复制开关时才改为逐卡复制）。 共享专家还可以单独指定 TP 组。列切分派若命中 `qrep_active`，则优先走 `DCPGroupColumnParallelOp`。

## 切开以后要付的代价

**TP 省下每张卡的显存和计算，付出的是算到合并位置时，各卡都要停下来通信、等结果齐了再继续。** 这笔代价分三样看：次数、每次搬多少、等多久。

**次数：每对矩阵一次，普通稠密层一层两次。** 普通稠密模型的一层有两对这样的计算：attention 一对，MLP 一对。**每对末尾一次，所以完整一层两次 All-Reduce**，整次主干前向的归约次数就是层数的两倍。

**每次搬多少：这批 token 的 hidden 向量，与权重多大无关。** 一次 All-Reduce 相加的是这对矩阵的输出：本步每个 token 一行、每行 hidden 宽。每张卡交给这次操作的数据量只取决于本步激活形状（BF16 是 16 位浮点格式，每个数占 `2 B`）：

$$\text{Payload}_{\text{All-Reduce}} = T \times H \times \text{bytes} \qquad \text{（只计激活张量）}$$

| 统计项（示意模型：40 层，hidden 宽 $H = 1024$，BF16 每数 2 B） | 计算式 | 结果 |
| --- | --- | --- |
| 每层 All-Reduce 次数 | attention 1 次 + MLP 1 次 | **2 次** |
| 40 层一次前向的次数 | $40 \times 2$ | **80 次** |
| 4 个 token 时每次逻辑载荷 | $4 \times 1024 \times 2\text{ B}$ | $8{,}192\text{ B} =$ **8 KiB** |
| 4000 个 token 时每次逻辑载荷 | $4000 \times 1024 \times 2\text{ B}$ | $8{,}192{,}000\text{ B} \approx$ **7.81 MiB** |

这里算的是每张卡交给操作的逻辑载荷；通信库实际怎么传，例如环状（ring）算法里 $N$ 张卡时每张卡要发出约 $2(N-1)/N$ 倍的载荷，见[集合通信的通信量](collective-communication.md#通信量里的-n-和-m-到底数什么)。两头各有代价：一次只算几个 token 时每次只搬几 KiB，但每次都要全组到齐才能往下走，几十上百次的固定开销累积起来；一次处理很长的提示词时，每次要搬几 MiB，字节本身就要花时间。

**等多久：每次合并都是一个集合点。** All-Reduce 要等组里每张卡都算完自己那份才能加，最慢的那张卡决定大家什么时候继续；每层两次，一次前向就要停几十上百次。所以 TP 组一般放在单机高速互联 **HCCS**（Huawei Cache Coherence System，华为昇腾机内卡间高速总线）内部，避免跨机器走更慢的 **RoCE**（RDMA over Converged Ethernet，基于以太网的远程直接内存访问网络）导致每层同步拉长。

**把上面的 2D 字节账放进 3D 空间看切分与跨卡落位。** 下方交互 3D 用一个 4 张卡（`TP4`）的整数算例演示同一次 `down` 行并行投影：输入 `X [4, 8]` 沿列切为每卡 `[4, 2]`，权重 `W [8, 4]` 沿同号输入行切为每卡 `[2, 4]` 常驻各卡显存（推理期间权重片原地不动，不随请求搬动）；各卡算出形状完整、数值未齐的 `[4, 4]` 部分和，最后由一次 All-Reduce 对应相加，每张卡都得到完整输出 `Y [4, 4]`：

```wiki-scene
parallel-mechanism:5
```

想在真实的 8 卡服务器物理拓扑里对照每张 NPU 模组常驻的显存分片与机内 HCCS 互联位置，可直接打开 [Atlas 800T A2 8 卡服务器主板 3D 视角](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2)，或直接查看 [Qwen3-8B TP=2 3D 显存与权重分片透视](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2&deploy=eyJ2IjoxLCJtIjoicXdlbjMtOGIiLCJjIjoiYTItNjRnIiwidHAiOjIsInBwIjoxLCJkcCI6MSwiZXAiOjAsInIiOjIsImNnIjo2NCwidSI6MC45MiwidyI6Ny42MjksImt2Ijo0OC44NDEsInJ0IjozLjgzNSwib29tIjoiZml0cyIsIm1uIjoiUXdlbi9Rd2VuMy04QiIsInByIjoiYmYxNiIsIm1sIjo0MDk2MH0)。

TP 分的是**同一次矩阵计算**；[DP（data parallel，数据并行）](data-parallel.md)分的是**不同请求或批次**；[EP（expert parallel，专家并行）](expert-parallel.md)分的是**完整专家**——专家是小前馈网络，输入要送到持有被选专家的卡。三者能同时使用：先把请求交给某个执行组，组内用 TP 合算矩阵，需要专家时再按 EP 找到相应的卡。

## 落到标准部署：Qwen3-8B 的 TP=2 与 Qwen3-30B-A3B 的 KV 复制拐点

把前面的通用规律落到 `v0.34.0` 标准稠密标尺 **`Qwen3-8B`**（`36` 层、隐藏宽度 `H = 4096`、`32` 个查询头、`8` 个 KV 头、每头 `128` 维、SwiGLU 中间宽度 `I = 12288`、`BF16` 精度）的 **`TP=2`** 两卡部署上。每一层完全对称，固定触发 **`2` 次** `All-Reduce`：

```wiki-diagram
file: tensor-parallel-forward-qwen3
```

| 子层（`Qwen3-8B`，`TP=2` 每卡视图） | 列切与本地计算 | 行切与通信边界 |
| --- | --- | --- |
| **分组查询注意力（GQA）块** | `QKVParallelLinear` 按头列切：每卡 **`16` 个查询头 + `4` 个 KV 头**（本地 `q_norm`/`k_norm` 归一化 + 旋转位置编码 RoPE + 融合注意力） | `RowParallelLinear` 输出投影 `o_proj` 产出 `[T, 4096]` 部分和 → **第 1 次 `All-Reduce`** |
| **SwiGLU 稠密前馈块** | `MergedColumnParallelLinear` 合并列切 `gate_up`：每卡输出 **`12,288` 维**（`6,144` 门控 + `6,144` 升维），本地 `SiluAndMul` 门控激活得 `[T, 6144]` | `RowParallelLinear` 降维投影 `down_proj` 产出 `[T, 4096]` 部分和 → **第 2 次 `All-Reduce`** |
| **整座 `36` 层主干合计** | 每卡权重分片各半（`BF16` 静态权重由 `~15.26 GiB` 分摊至每卡 `~7.63 GiB`） | 固定 **`2 × 36 = 72` 次** `All-Reduce`（层外词嵌入归约与 `lm_head` 出口全收集另计） |

**KV 头触底复制拐点：`Qwen3-30B-A3B` 从 `TP=4` 扩到 `TP=8`。** `Qwen3-30B-A3B` 有 `32` 个查询头，但只有 **`n_kv = 4`** 个 KV 头（每头 `128` 维）：

- 在 **`TP=4`** 时，每张卡分到 `8` 个查询头和 **`1` 个 KV 头**（`4 ÷ 4 = 1`，零复制），每卡每块（`128` token）BF16 KV cache 为 `3 MiB`。
- 扩到 **`TP=8`** 时，`TP > n_kv`（`8 > 4`）：查询头继续减半为每卡 `4` 个，但每张卡必须保底驻留 **`1` 个完整 KV 头**（每 `2` 张卡复制同一份 KV 头，`num_kv_head_replicas = 8 ÷ 4 = 2`）。单卡 KV cache 仍停在 `3 MiB/块`，不再随 TP 翻倍继续减半（完整推导见 [GQA 的 KV 头复制一节](gqa.md#张量并行时kv-头不够分就要复制)）。

```wiki-tool
tool: formula-ruler
mode: tp-shard-comm
model: qwen3-8b
title: 随文活体算例标尺 · TP 权重分片与归约通信载荷
summary: 调节 TP 并行度、权重精度与卡型，实时查看单卡分片权重 GiB、列切→行切每层 All-Reduce 次数与单步激活通信字节数。
```

> **延伸对照（历史双机 16 卡混合架构）**：在 `GLM-5.3-Flash`（`2×Atlas 800 A2`，`TP8 / DP2 / EP16`）这类混排 KDA 线性注意力、稀疏 MLA 与 288 路由专家的异构架构中，TP8 的 `134` 次通信、大批次混合步 `4.20 GiB` 载荷切换、KDA 与 MLA 切分分化以及固定 16 卡下 `TP4 / TP8 / TP16` 容量三档对比，已统一归档至独立全案分册：[GLM-5.3-Flash 分册四：双机 TP8/DP2/EP16 组网、通信账与并行耦合](glm-5-3-flash-parallel-comm.md#机内-tp8-与-dp2-协同kda-与稀疏-mla-切分差异场景-m-与空闲陪跑)。

### Ascend 910B3 实测：Qwen3-8B 从 TP=1 扩到 TP=8 为何出现负扩展？

纸面推演容易让人误以为“只要还留在单机 HCCS 高速总线内、也没触到 KV 复制拐点，加卡做 TP 就会越跑越快”。但在同一台八卡 `Ascend 910B3`（`releases/v0.34.0`、`CANN 9.3.0`，统一 `/v1/completions` `408 → 128` tok，完整记录见 [昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）上，固定显存占比 `u = 0.85`、`max_model_len = 32768`、`FULL_AND_PIECEWISE` 将 `Qwen3-8B` 从 `TP=1` 一路扩到 `TP=8` 时，虽然总 KV 容量放大了 **`10.94×`**（`256.5k → 2.81M tokens`），服务态的 **`16` 并发总吞吐**与**单并发每输出词平均耗时（TPOT）**却双双单调劣化：

```wiki-diagram
file: tp-fig-910b3-negative-scaling
```

下表给出同机五档真机实测对账（每卡可见显存 `60.96 GiB`，`u=0.85` 预算 `51.81 GiB`；前四行为 `INFO` 干净态，末行为 `TP=8` 开启 `VLLM_LOGGING_LEVEL=DEBUG` 热路径对照）：

| `Qwen3-8B` 档位（`u=0.85`） | 权重 / 卡 | `non_torch` / 卡 | 每卡可用 KV（总容量 `tokens`） | 图显存 (录图耗时) | `c=1` TTFT / TPOT (`ms`) | `c=16` TPOT (`ms`) | `c=16` 总吞吐 (`tok/s`) |
|---|---:|---:|---:|---|---:|---:|---:|
| **`TP=1`（`INFO`）** | `15.29 GiB` | `0.04 GiB` | `35.24 GiB`（`256,512`） | `0.60 GiB` (`25s`) | `103.55` / **`25.12`** | `27.02` | **`550.37`** |
| **`TP=2`（`INFO`）** | `7.66 GiB` | `0.44 GiB` | `42.47 GiB`（`618,368`） | `0.58 GiB` (`41–42s`) | `90.47` / **`26.96`** | `29.06` | `514.62` |
| **`TP=4`（`INFO`）** | `3.84 GiB` | `0.44 GiB` | `46.28 GiB`（`1,347,968`） | `0.53 GiB` (`43–44s`) | `97.39` / **`28.00`** | `29.26` | `508.22` |
| **`TP=8`（`INFO`）** | `1.94 GiB` | `0.44 GiB` | `48.19 GiB`（`2,806,912`） | `0.52 GiB` (`46s`) | `113.31` / **`32.74`** | `30.64` | **`474.28`** |
| **`TP=8`（`DEBUG`）** | `1.94 GiB` | `0.44 GiB` | `48.18–48.19 GiB`（`2,806,912`） | `0.52 GiB` (`43s`) | **`131.70`** / `33.14` | `34.47` | `425.46` |

由于本次在 `v0.34.0` + `CANN 9.3.0` 上已直接抓到 `FULL_AND_PIECEWISE` 设备时间线并证实 **`aclnnContiguous_Slice = 0`（`0.0%`，未检出整池 KV 复制，见[FlashAttention 页](ascend-flash-attention.md#真机剖析页交错-kv-视图与-cann-930-图模式零连续化闭环)）**，同时单卡与多卡全部统一为同机同接口同分布（`408 → 128` tok），两项历史混杂候选均已剥离，负扩展的核心机制落在两处：

1. **每步 `72` 处 `RowParallelLinear` 归约同步开销超过分片计算节省。** 在独立 `TP=4` 昇腾集合通信库 **HCCL** 微基准中（`M=2048, K=4096→1024, N=4096`，`BF16` 输出 `[2048, 4096] = 16 MiB`），单个矩阵乘算子 `MatMulV3` 相比单卡仅从 `256.43 µs` 降至 `70.50 µs`（省约 **`186 µs`**），紧随其后的 `hcom_allReduce_` 在两个采样步分别耗时 `2,674.26 µs` 与 **`864.88 µs`**，与前后计算核起止时间戳重叠为 **`0.0 µs`**（详细拆解见[集合通信页](collective-communication.md#ascend-910b3-真机标尺tp4-hccs-all-reduce-微基准与理论峰值落差)）。回到 `Qwen3-8B` 36 层主干源码，多卡 TP 每步固定穿过 **`36 × 2 = 72` 个**行并行归约点（每层 `o_proj` 与 `down_proj` 各 1 处；注意单并发 `c=1` 单次归约载荷仅 `8 KiB`、`c=16` 为 `128 KiB`，不可将 `16 MiB` 微基准的 `864.88 µs` 直接乘 `72` 套进单 token 账本）。当单卡已能装下权重且 `c ≤ 16` 尚未触及单卡 `256.5k` KV 容量上限时，虽然 `TP=2` 将 `c=1` 的 `408`-tok 预填充 `TTFT` 短暂压低至 `90.47 ms`（`TP=4/8` 回升至 `97.39 / 113.31 ms`），但 128 步解码的跨卡同步等待使 `TPOT` 与整机吞吐全程单调回落。
2. **多卡 HCCL 缓冲区跳变与 `DEBUG` 热路径税。** 从 `TP=1` 切到 `TP=2/4/8` 时，HCCL 通信域初始化使 `non_torch` 从 `0.04 GiB` 跳变至 **`0.44 GiB`/卡**（而 `CANN 9.3.0` 图显存收敛于 `0.60 → 0.52 GiB`，见[显存预算页](kv-cache-memory-profiling.md)）；若误留 `VLLM_LOGGING_LEVEL=DEBUG`，每步显存统计查询与图输入 `data_ptr()` 校验会进一步令 `TP=8` 的 `c=1` `TTFT` 增加 **`+16.2%`**、`c=16` 吞吐再降 **`-10.3%`**。因此，**单卡装得下时应优先多起 `TP=1` 独立副本横向扩容，仅在超长上下文或超高并发必须突破单卡 `256.5k` KV 词位时才扩 TP。**

## 形状相同为什么数值还不完整

看下面两张卡上同一个输出位置。行切后，每卡只乘了本地那几行权重。两项贡献可能一正一负，拿其中一项乘以卡数得不到正确答案。先相加再激活，才与原来的矩阵乘一致。

```wiki-diagram
file: tp-fig-myths
```

列切则不同。MLP 门控和逐头注意力可直接使用本卡列分片，行切投影后才归约。需要完整词表分数的 `lm_head` 等环节才做 All-Gather。一次 hidden All-Reduce 的载荷取决于本步 `[T, H]` 和激活精度，图回放也要执行这次通信。

估算容量时，把可切分矩阵与逐卡复制的低秩输入投影、未开 DCP 时的 MLA 潜向量分开。[GQA](gqa.md) 在 `TP > n_kv` 时每卡至少保留一个 KV 头。符合条件的线性层还会在 `process_weights_after_loading` 中经 `maybe_trans_nz` 转成 `FRACTAL_NZ`，出现瞬时峰值。首次前向可能再创建常驻缓冲；固定水位下，KV 池扩大也可能增加录图开销。

若要把不同层分给不同卡，见[流水线并行](pipeline-parallel.md)。若希望在纯 DP 解码节点上消除重复权重，[细粒度 TP](fine-grained-tp.md) 会沿 DP 维为特定模块另建通信组。

## 怎么开：昇腾 TP 启动配方与排障速查

命令行使用 `--tensor-parallel-size`（短名 `-tp`），`EngineArgs` 与离线 `LLM` 同名参数为 `tensor_parallel_size`，默认 `1`（不开分片）、下界 `ge=1`（`0` 和负数不表示自动选卡）。

以下两组配方面向 `Ascend 910B3`（`60.96 GiB` 进程可见显存），预留录图显存余量并保持 `npugraph_ex` 兼容：

```bash
# 1. Qwen3-8B 两卡张量并行（单卡装得下且 c <= 16 时优先 TP=1；需要更大 KV 池抗高并发再上 TP=2）
vllm serve Qwen/Qwen3-8B \
    --tensor-parallel-size 2 \
    --max-model-len 32768 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'

# 2. Qwen3-30B-A3B 四卡 TP=4 + EP=4（卡在 n_kv=4 零复制拐点，避免扩 TP=8 触发 KV 跨卡复制）
vllm serve Qwen/Qwen3-30B-A3B \
    --tensor-parallel-size 4 \
    --enable-expert-parallel \
    --max-model-len 32768 \
    --gpu-memory-utilization 0.88 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'
```

- **为什么这样配**：`--gpu-memory-utilization 0.85 / 0.88` 避开 历史测量中 `0.92` 在录图期触发显存耗尽的风险；`FULL_DECODE_ONLY` 兼顾 Decode 整图加速与 `npugraph_ex` 兼容；`Qwen3-30B-A3B` 停在 `TP=4` 刚好让每张卡分到 `1` 个完整 KV 头、零跨卡复制。

### 会报什么错

| 触发条件 | 报错类型与检查点 | 排查要点 |
| --- | --- | --- |
| 注意力总头数不能被 TP 整除 | `ValueError: Total number of attention heads (...) must be divisible by tensor parallel size (...).`（`ModelConfig.verify_with_parallel_config`） | 调整 `-tp` 为总查询头数的约数，同时核对 KV 头数与列/行投影整除要求 |
| TP 为 `0` 或负数 | `ParallelConfig` 字段 `ge=1` 校验拒绝 | 设为正整数（默认 `1`） |
| 开启昇腾序列并行但 `tp_size <= 1` | `AssertionError: Sequence parallelism is only supported when tp_size > 1.`（`NPUPlatform.check_and_update_config`） | 序列并行必须建立在 `TP > 1` 之上，MoE 场景须同时开启 EP（昇腾补丁支持单组 `DP = 1`） |

## 选择张量并行度前要核对什么

在单机或多机配置 TP 之前，先逐项核对下表边界（历史双机 `16` 卡 `GLM-5.3-Flash` 的 `TP8` 134 次通信、场景 M `4.20 GiB` 与 `TP4 / TP8 / TP16` 三档容量对比详见 [GLM-5.3-Flash 分册四](glm-5-3-flash-parallel-comm.md#机内-tp8-与-dp2-协同kda-与稀疏-mla-切分差异场景-m-与空闲陪跑)）：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **头数与上下文并行整除** | 注意力总头数须整除 `TP`（`n_q % TP == 0`）；GQA 须满足 `TP <= n_kv => n_kv % TP == 0` 或 `TP > n_kv => TP % n_kv == 0`；开启上下文并行时 `PCP=1` 须 `TP % DCP == 0`、`PCP>1` 须 `DCP ∈ {1, PCP, TP×PCP}`；下界 `ge=1` | 启动期直接抛 `ValueError`；`0` 或负数不表示自动选卡 |
| **`TP > n_kv` 与 MLA 复制不缩减 KV** | GQA 当 `TP > n_kv` 时每卡保底 `1` 个 KV 头并跨卡复制（如 `Qwen3-30B-A3B` 在 `TP=8`）；MLA 未开 `DCP` 时潜向量每卡完整复制 | 扩 TP 无法继续压缩单卡 KV 单价；需改用 DP、KV 量化或上下文并行 |
| **权重分形转换与运行时副本余量** | 昇腾 `process_weights_after_loading` 会把线性层权重转为 `FRACTAL_NZ` 分形排布（`maybe_trans_nz`），部分模型首次前向还会创建常驻缓冲 | 仅按“静态权重 ÷ TP”估算易在加载转换或首次前向触发 **OOM**（显存溢出），须留出显存余量 |
| **单机装得下却盲目放大 TP** | `Ascend 910B3` 同机 `Qwen3-8B`（`u=0.85`、`c=16`、图内 KV Slice 已归零）由 TP1 扩至 TP8，吞吐从 `550.37` 降到 `474.28 tok/s`（`-13.8%`），`c=1` TPOT 从 `25.12` 升至 `32.74 ms` | 单机装得下且未触 KV 容量墙时优先最小可用 TP（多副本横向扩容），扩卡前在目标并发实测吞吐与 TPOT |
| **跨机器拉大 TP 组** | TP 每层触发 `2` 次同步集合归约，跨机走 RoCE 会把每层等待拖长到跨机链路 | 尽量把 TP 留在单机 HCCS 内部；模型装不下时优先用机内 TP + 跨机 PP / EP |
| **叠加序列并行（SP）与细粒度 TP** | 昇腾开启序列并行要求 `tp_size > 1` 且 MoE 须开 EP（`patch_parallel_config.py` 允许 `DP = 1`）；细粒度 TP 沿 DP 维另建组并替换普通 TP | 违反约束会在启动检查抛 `AssertionError` / `ValueError`，或在大 TP 小 DP 下导致权重反涨 |
| **行并行偏置重复计入** | 行并行各卡输出部分和，完整偏置 `bias` 只能加一次；`reduce_results=False`、`bias=True` 且 `skip_bias_add=False` 会直接报错 | 保持默认 `reduce_results=True` 或由外层统一处理偏置 |

## 对照源码

### 源码位置

**读源码存储形状时先核对转置**：正文按数学方向 $Y = X \cdot W$（$W$ 写作 `[输入维, 输出维]`）讲解，列切沿输出维、行切沿输入维；PyTorch / vLLM 中线性层权重按转置 `[输出维, 输入维]` 存储，因此 `ColumnParallelLinear` 切第 `0` 维、`RowParallelLinear` 切第 `1` 维，数学切分方向与正文完全一致。

- **模型配置与标尺维度**：`Qwen3-8B`（`36` 层、`32` Q 头、`8` KV 头、`I=12288`）与 `Qwen3-30B-A3B`（`48` 层、`32` Q 头、`4` KV 头）取自官方 `config.json` [S1][S2]。
- **上游 TP 建组、默认成对参数、头复制与词表出口（`vllm@62d4bc3c`）**：参数与 CLI 见 `parallel.py` 与 `arg_utils.py` [C3][C4]；头数整除与 `get_num_kv_heads`（含 `use_mla=True -> 1`）见 `model.py` [C5][C6]；TP 通信组初始化见 `parallel_state.py` [C7]；`ColumnParallelLinear`（及 `QKVParallelLinear` / `MergedColumnParallelLinear`）默认 `gather_output=False`、GQA `num_kv_head_replicas` 复制、`RowParallelLinear` 默认 `input_is_parallel=True` / `reduce_results=True` 与 `tensor_model_parallel_all_reduce` 见 `linear.py` [C8][C9][C10][C11]；词表出口 `LogitsProcessor._gather_logits` 默认沿词表维 All-Gather 见 `logits_processor.py` [C12]。
- **昇腾权重排布、算子分派与实测基线（`vllm-ascend@4fdaeb39`）**：`process_weights_after_loading` 经 `maybe_trans_nz` 按条件将线性层权重转为 `FRACTAL_NZ` 见 `ops/linear.py` [C13]；`get_parallel_op` 依次检查细粒度并行或专用融合算子，未命中回落标准 TP 组，且共享专家切分与序列并行解耦（仅 `shared_expert_dp_enabled()` 时逐卡复制）见 `ops/linear_op.py` [C14]；SP 对 `tp_size > 1` 与 MoE EP 校验见 `platform.py` [C15]；`Ascend 910B3`（`CANN 9.3.0`）上 `MatMulV3`（`256.43 µs`）、`TP=4` HCCL 微基准（分片 `70.50 µs` vs 稳态 `hcom_allReduce_` `864.88 µs`）及同机 `Qwen3-8B` `TP=1→2→4→8` 负扩展与 `DEBUG` 对照实测见归档快照（详见 [昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）[M16][M17]。Kimi 专用 `o_proj` 融合有 BF16、组大小与形状限制 [C18]。MoE 序列并行生效时会告警并关闭量化归约 [C19]。
- **推导与待核边界**：开篇 `x=[1,2]`、`40` 层、`H=1024`、`4` 头与 `8` 词表算例为教学示意设定 [A]；单层 `2` 次归约、`Qwen3-8B` `72` 次归约与 `Payload = T × H × bytes` 载荷账由矩阵维度推导 [D]；待核：`Qwen3-8B` 在 `c > 16` 超长上下文打满单卡 `256.5k` KV 池后的高并发 TP 正收益交叉点 [I]。
