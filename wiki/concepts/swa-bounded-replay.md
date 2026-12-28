---
id: swa-bounded-replay
title: 'SWA bounded replay：历史窗口丢了，为什么只重算一小段'
type: feature
origin: direct
legacyAnchors:
  放回-glm-双机不能直接套哪一步: 生态实现与并行配置边界核对
  常见误解: 生态实现与并行配置边界核对
  生产边界与防坑速查表: 生态实现与并行配置边界核对
summary: >-
  SWA bounded replay（滑动窗口注意力有界回放）在近期滑窗状态缺失时，只重算已命中前缀末尾一段固定长度的 token，用常数级有界开销恢复可继续生成的近似窗口状态；本页用窗口为 3 的教学算例推演误差为何跨层传播，并理清 128/134/140 三口径与 off/mask/compact 两层验收法。
aliases:
  - SWA
  - Sliding Window Attention
  - SWA Bounded Replay
  - 有界回放
  - 滑窗重算
  - 滑动窗口回放
  - YOCO
  - Zero SWA Caching
  - compact
  - mask compact 等价
  - 128 134 140
chapters:
  - '02'
order: 2
sources:
  - 'https://arxiv.org/html/2609.19969v1'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/doc/inference_deployment_qa.md'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/deepinfer/environ.py'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/deepinfer/model_executor/input_metadata/yoco.py'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/deepinfer/model_executor/models/v4_modules/yoco.py'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/examples/yoco/README.md'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/deepinfer/worker/cache_engine.py'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/csrc/engine/input_metadata/prepare_tensor_input_v4.cpp#L202-L359'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/examples/yoco/yoco_equiv.py#L371-L393'
  - 'vllm@62d4bc3c:vllm/v1/kv_cache_interface.py#L915-L923'
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/deepseek_v41/cache_config.py#L27-L60'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L633-L635'
relations:
  - to: attention-qkv
    kind: builds-on
    note: 滑动窗口注意力将标准因果注意力的可见历史截断为最近固定窗口
  - to: kv-cache
    kind: builds-on
    note: 区分分页全局历史、逐层滑窗状态与运行中间态
  - to: prefix-caching
    kind: builds-on
    note: 命中全局前缀块但滑窗状态已淘汰时，触发本页的有界回放恢复
  - to: linear-attention
    kind: alternative-to
    note: 两者都将单步访存压到 O(1) 有界开销：SWA 截断到固定近期窗口，线性注意力则压进定长递推矩阵
  - to: sparse-attention
    kind: alternative-to
    note: 滑动窗口按固定近邻范围淘汰旧历史；内容稀疏注意力保留全历史并按查询动态挑选
verified:
  - releases/v0.30.0
evidence: C
contradicts: []
updated: '2026-12-12'
---

在采用 **SWA（Sliding Window Attention，滑动窗口注意力——每层只回看最近固定窗口 $W$）** 的长上下文模型里，当远距离全局历史块仍在缓存中、但近期滑窗状态已过期回收时，引擎无需重算整条超长前缀，只取已命中前缀末尾一段封顶长度的 token 重新跑前向来填回窗口。「有界」代表重算长度封顶、恢复开销不随前缀总长膨胀，代价是多层窗口左边界之外的信息截断会使恢复结果与从头完整重算存在数值近似。

## 长历史还在，为什么仍不能直接继续回答

先和标准全注意力模型做对照：在全站主基线标尺 **`Qwen3-8B`** 或 **`Qwen3-30B-A3B`** 这类全因果模型里，每一层都保存从第 `0` 个词到当前词的完整 [KV cache](kv-cache.md)（键值缓存）；只要前缀缓存命中，就能直接接着算新词（普通滑窗配置在 `v0.30.0` 下则由上游 `SlidingWindowSpec` 配合昇腾 `sparse_mode=4` 管理可见窗口）。

而面向百万级长文档问答的跨层共享架构（本页以 **DeepSeek-V4.1-Flash** 为例，下文简称 **V4.1**，完整结构见 [DeepSeek-V4.1-Flash 全案](deepseek-v4-1-flash.md)）为了大幅压缩显存，把历史拆成两种寿命不同的状态：**block KV**（按固定块长期保存的全局共享历史，供后续位置查远文）与 **SWA 窗口状态**（各层只读最近固定窗口的近期滑窗环）。两者生成与保留周期不同，找回全局 `block KV` 不代表末尾滑窗状态也还在。

当长文档的全局历史（`block KV`）仍在缓存中、但某层末尾的滑窗状态已经过期回收时，接着生成前必须先把这层窗口补回来。**回放（replay）**就是取回原先的 token 编号，再跑一段前向把滑窗填满。V4.1 限制回放长度，只重算末尾一小段，以有界工作量换取可继续生成的近似窗口：

```wiki-diagram
file: swa-replay-state
```

图中「长历史还在」很关键：回放不是假装模型没见过更早的内容，它继续读取已保存的全局 `block KV`，只把缺失的 SWA 滑窗补回来。另一方面，恢复出的近似窗口会影响后续层的计算，不能把「没有覆写旧 `block KV`」理解为「新输出绝不会变」。

## 只回放三个位置，究竟少看了什么

把真实窗口缩成 **`3` 个位置的教学例子**（窗口长 $W = 3$）。设需要恢复位置 `7, 8, 9`，从位置 `7` 开始回放，并约定窗口包含当前位置本身。完整计算与有界回放的可见范围对照如下：

| 正在计算的位置 | 完整 SWA 能读什么 | 从位置 `7` 开始回放能读什么 |
| --- | --- | --- |
| `7` | `5、6、7` | `7` |
| `8` | `6、7、8` | `7、8` |
| `9` | `7、8、9` | `7、8、9` |

前两个位置少看了窗口边界外的 `5` 和 `6`。位置 `9` 表面上编号范围相同，但如果上一层算出的 `7、8` 向量已变，下一层读到的就是不同输入，结果照样会产生偏差——这就是为什么**「末尾已经凑齐一个完整窗口」不能证明逐层数值恢复精确**。

把数值算出来更直观：令位置 `5, 6, 7, 8, 9` 的输入分别为 `0, 0, 6, 6, 6`，每层暂用「对窗口内值取算术平均」代替真实注意力（仅用于演示误差如何跨层传播，真实注意力含加权 Softmax，不可用均值估算真实误差）：

```wiki-diagram
file: swa-replay-intuition
```

完整计算时，第 `1` 层位置 `7` 读 `(0, 0, 6)` 得 `2`，位置 `8` 读 `(0, 6, 6)` 得 `4`，位置 `9` 读 `(6, 6, 6)` 得 `6`；从 `7` 开始回放时只剩三个 `6`。进入第 `2` 层，位置 `9` 在两条路径都读位置 `7, 8, 9`，却算出截然不同的结果：

$$y^{(2)}_{\text{full}}(9) = \frac{2 + 4 + 6}{3} = 4, \qquad y^{(2)}_{\text{replay}}(9) = \frac{6 + 6 + 6}{3} = 6$$

| 层与位置（窗口 $W = 3$ 均值示意） | 完整计算算式与结果 | 从位置 `7` 有界回放算式与结果 |
| --- | --- | --- |
| 第 `1` 层位置 `7` | $(0 + 0 + 6) \div 3 = \mathbf{2}$ | $6 \div 1 = \mathbf{6}$ |
| 第 `1` 层位置 `8` | $(0 + 6 + 6) \div 3 = \mathbf{4}$ | $(6 + 6) \div 2 = \mathbf{6}$ |
| 第 `1` 层位置 `9` | $(6 + 6 + 6) \div 3 = \mathbf{6}$ | $(6 + 6 + 6) \div 3 = \mathbf{6}$ |
| 第 `2` 层位置 `9`（同读 `7、8、9`） | $(2 + 4 + 6) \div 3 = \mathbf{4}$ | $(6 + 6 + 6) \div 3 = \mathbf{6}$ |

一般地，回放起点为 $s$、当前位置为 $i$、窗口长为 $W$ 时，实际可见起点为 $\max(s,\; i - W + 1)$。如果想精确恢复第 $L$ 层末尾，每退一层窗口依赖就再向左扩宽 $W - 1$ 个位置，依赖锥随层数线性扩张；这也意味着近似恢复出的末尾状态直接取决于回放起点 $s$——同一条请求若在不同前缀命中点恢复，新增后缀输出可能出现细微漂移，不能要求逐位相同，近似质量是否可接受须用具体模型与任务评测判断。

## Encoder 与 decoder 回放解决的是两件事

这里的 `encoder`、`decoder` 指语言模型自身的前半层与后半层，而非独立视觉编码服务。V4.1 采用 **CED（Cross-layer Encoder-Decoder，跨层编解码）** 架构：前半层（encoder）一次性为后半层（decoder）产出全局共享 KV，而后半层的 SWA 滑窗仍须逐层维护。开源参考实现以 **YoCo**（You Only Cache Once，只缓存一次全局 KV 的跨层共享范式）命名这套路径：

| 回放路径 | 触发时机 | 回放后得到什么 |
| --- | --- | --- |
| **Encoder SWA bounded replay** | 命中了全局 `block KV`，但缺失对应的前半层 SWA 滑窗状态 | 重放命中前缀末尾一段，再与未命中后缀一起前向；旧 `block KV` 保留，回放段重建 SWA，新后缀产出新两类历史 |
| **Decoder SWA bounded replay** | Prefill 阶段后半层只需末尾窗口即可进入 Decode，无需把全部超长前缀送过后半层 | 只让保留的提示词末尾进入后半层准备窗口；该窗口仅服务当前生成，不入前缀缓存 |

报告用 `128` 个位置做有界回放，相比其按 `20 × 128 = 2,560` 核算的 `20` 层精确恢复开销（按上节每层左扩 $W - 1 = 127$ 推算单输出精确感受野为 $1 + 20 \times 127 = 2{,}541$），大幅削减了送入这些层的输入长度；所谓「常数开销」指**固定模型下不随已命中上下文长度增长**（仍随层数与宽度线性变化）。作为对照，前代 V4 的 **Zero SWA Caching（零滑窗缓存）** 完全不存滑窗状态，每次命中都做精确重算，误差为零但重建更贵；V4.1 改用短期留存加有界近似回放，两者恢复保证不同。

## 128、134、140 为什么不能当成同一个参数

三个数字分别服务于模型窗口语义、投机回退余量与执行留存配置，绝不能混为一谈（模型完整结构参数见 [DeepSeek-V4.1-Flash 配置页](deepseek-v4-1-flash.md#固定配置里哪些数字属于哪一部分)）：

| 数字 | 在该架构中的含义 |
| --- | --- |
| **`128`** | SWA 模型窗口长度；生产文档也以 `128` 为状态保存与 `block KV` 的位置对齐粒度 |
| **`134`** | 生产窗口环大小：`128` 个窗口位置加上 `6` 个投机解码回退余量（默认 `5` 步投机 + `1`） |
| **`140`** | 开源参考 README 推荐的 decoder 截断保留长度——一个满足约束（$\ge 134$）的执行设置，并非把模型窗口改成了 `140` |

实际保留长度必须至少覆盖「窗口 + 当前最大回退长度」（开源快照取用户设置与「投机步数 + `1`」的较大值）；一旦调大投机步数，必须同步复查保留长度是否越界。

用长度 $L = 1{,}000$ 的教学输入走一遍生产命中与回退策略（块粒度 `128`，留尾 `134`）：

$$L_{\text{hit}} = \left\lfloor \frac{1{,}000 - 134}{128} \right\rfloor \times 128 = 768, \qquad L_{\text{replay}} = 768 - 640 = 128$$

| 步骤（$L = 1{,}000$，块粒度 `128`，留尾 `134` 示意） | 算式 | 结果 |
| --- | --- | --- |
| 命中上限（先扣留尾 `134`） | $1{,}000 - 134$ | `866` |
| 按完整块向下对齐 | $\lfloor 866 \div 128 \rfloor \times 128$ | **`768`**（位置 `0–767`） |
| 若末尾窗口缺失，后退一块 | $768 - 128$ | **`640`** |
| 已命中但需回放的段 / 未命中新后缀 | $768 - 640$ / $1{,}000 - 768$ | **回放 `128` 位**（`640–767`）/ **新后缀 `232` 位**（`768–999`） |

两段都需要算，但性质不同：`640–767` 是「历史已命中、因窗口缺失触发有界回放」，`768–999` 是「原先未命中的新输入」，监控与排查时应分开统计。下图把前文的 `2` 层误差传播锥、`128 / 134 / 140` 标尺、`L = 1,000` 三段切分收在一张总览里，并在底部预先引出下一节用于定位偏差的 `off / mask / compact` 三种截断模式网格：

```wiki-diagram
file: swa-bounded-replay-fig-window-modes
```

## 结果不一致时，用三种模式分开查

排查跨卡切分（尤其是 **CP，Context Parallel 上下文并行**——把长上下文沿序列维切分给多张卡，边界处交换滑窗数据）或截断实现偏差时，参考实现把后半层截断拆成三种模式：**`off`**（不截断完整基线）、**`mask`**（保留全部输入行，仅用掩码限制 SWA 可见范围，隔离「可见域变化」与「物理裁行搬运」两个变量）和 **`compact`**（在保持与 `mask` 相同可见范围的前提下物理裁除多余输入行；若早期分块整段落在保留区间前，仍留最后 `1` 行作占位且不写入 SWA 环，故行数不为零）：

```wiki-diagram
file: swa-replay-flow
```

验证必须固定权重、输入序列与同一条**参考轨迹**（每步喂入相同已确定前缀，避免首处偏差放大），逐位置比较对数概率（`logprob`）与前 $K$ 候选（`top-K`）：

| 对照结果 | 支持什么判断 | 下一步工程动作 |
| --- | --- | --- |
| `mask` 与 `compact` 在保留区间不一致 | 两种等价可见域的实现或配置存在 Bug | 核对保留行索引、可见键范围、写入槽位、CP 切分与扩展二进制版本 |
| `mask == compact`，但两者与 `off` 有差异 | 两路径在当前设定口径下一致；但若两者共用了错误的窗口边界仍会相等，须先核验参考可见域正确，才能将差异归因于窗口截断近似本身 | 先核对保留窗口边界与参考可见域，再在业务评测集评估近似质量与首次分歧 |
| `compact` 数值正确，但端到端速度没变 | 后半层计算不是当前主要瓶颈 | 检查短长请求比例、后半实际裁行率以及调度/通信占比 |

记住两层验收铁律：**`mask == compact` 仅验证两路径在同口径下对齐，绝不等于有界回放与完整重算（`off`）数值等价。**

## 生态实现与并行配置边界核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线及生态参考） | 失败表现与工程处置 |
| --- | --- | --- |
| **把 DeepInfer 环境变量套到 vLLM Ascend** | `DEEPINFER_YOCO_PREFILL_TRUNCATION_MODE` / `KEEP_TOKENS` 仅属 DeepInfer 仓库 | vLLM Ascend 不识别该环境变量；昇腾 `v0.30.0` 尚无 V4.1 有界回放子批收拢，需升级 `v0.32.0rc+` 使用 **MRV2（第二代模型执行器 `ModelRunner V2`）** 的 `DecoderReplayState` |
| **保留长度小于「窗口 + 最大回退」** | 调大投机解码（MTP）步数后，未同步提高 `KEEP_TOKENS` 覆盖 $W + (\text{spec\_steps} + 1)$ | 启动或元数据准备阶段校验失败；先核对实际回退余量再定保留长度 |
| **Python 源码与编译扩展版本错配** | 更新 Python 层但残留旧版 C++ 扩展（缺 `PrepareArgs.yoco_prefill_truncation_mode`） | 运行时抛属性缺失或元数据布局错乱；务必从同一提交重新编译扩展 |
| **CP 与 EP 整除约束（DeepInfer 端到端对数概率 L2 校验）** | 多卡并行开启上下文并行（CP）与专家并行（EP）时要求 CP 能整除 EP | 启动或并行分组报错；确保两次对照除截断模式外其余配置完全一致 |
| **短输入或零误差容忍业务盲目开截断** | 输入长度短于保留区间时 `compact` 无行可裁，只增元数据整理开销；对逐位精确有硬要求的业务不能接受截断近似 | 短输入与高敏感任务先保留完整基线（`off`）实测后再决定 |

## 对照源码

### 怎么开

- **vLLM 与 vLLM Ascend（`v0.30.0` 主基线）**：通用滑动窗口注意力由模型配置的 `sliding_window` 自动触发，上游构造 `SlidingWindowSpec`，昇腾在 `attention_v1.py` 中自动配置 `sparse_mode = 4`、`pre_tokens = sliding_window`、`next_tokens = 0`[C10][C12]；DeepSeek-V4.1 的环形滑窗规格位于 `models/deepseek_v41/cache_config.py`（`v0.32.0rc+` 起扩展 `bounded_replay` 与 MRV2 `DecoderReplayState`，见上方版本演进矩阵）[C11]。
- **DeepInfer 参考快照（`774ce244`）**：环境变量 `DEEPINFER_YOCO_PREFILL_TRUNCATION_MODE` 默认 `off`，生产加速设 `compact` 并显式设 `DEEPINFER_YOCO_PREFILL_KEEP_TOKENS=140`（排查布局用 `mask`）；L1 元数据等价检查入口为 `python examples/yoco/yoco_equiv.py mask-compact --keep-tokens 140 --window 128`（需一张可见设备供锁页内存初始化），L2 端到端对数概率对照见 `examples/yoco/run_yoco_equiv_l2.sh`[S6]。

### 源码位置

- **论文与生产规则**：多层依赖、Encoder/Decoder 双回放路径及与 Zero SWA Caching 的区别见论文 §2.2 与 §3.2.2[S1]；`128 / 134` 窗口环与命中回退规则见部署说明[S2]。
- **DeepInfer 参考实现（`774ce244`）**：环境变量默认与窗口覆盖校验见 `deepinfer/environ.py`[C3]；`YocoMetadataMixin`、`compact_yoco_boundary`、运行期环大小与 C++ 分块占位行裁剪见 `yoco.py`、`cache_engine.py`、`prepare_tensor_input_v4.cpp` 与 `yoco_equiv.py`[C4][C7]；L1/L2 等价性实验指南见 `examples/yoco/README.md`[S6]。
- **vLLM 与 vLLM Ascend（`v0.30.0` 主基线）**：上游 `SlidingWindowSpec` 见 `vllm@62d4bc3c:vllm/v1/kv_cache_interface.py#L915-L923`[C10]；昇腾 DeepSeek-V4.1 `STATE_RING_ROWS = 32` 与 `make_swa_cache_spec` 见 `vllm-ascend@c09d3e20:vllm_ascend/models/deepseek_v41/cache_config.py#L27-L60`[C11]；通用 SWA `sparse_mode = 4` 配置见 `vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L633-L635`[C12]。
- **推导、示意与待核边界**：窗口 $W = 3$ 均值算例与 $L = 1{,}000$ 输入为教学假设设定[A]；可见起点公式 $\max(s, i - W + 1)$、第 `2` 层 `4` vs `6` 偏差与 `640 / 128 / 232` 三段切分为严格推导[D]；生产外部缓存服务的真实命中延迟与 L2 端到端质量评测尚无本站硬件实测结果[I]。
