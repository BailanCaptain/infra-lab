---
id: graph-mode-layer
title: graph mode：录一次执行次序，之后整串回放
type: feature
summary: >-
  从主机 CPU 逐算子提交任务讲起，说明图模式（graph mode）录下的是执行次序与地址而非计算结果；以 v0.34.0 标准 Qwen3-8B 分段/整图预设与自动 35 档捕获宽度走通编译改写、图捕获、运行期回放判据、持久缓冲刷新与 Xlite 旁路。
legacyAnchors:
  复杂异构实战对照glm-双机的-7-张图五条判据与边界: 这一轮回放哪一张图：运行期判据与跨组对齐
  官方双机上录了哪-7-张图: 启动时录、运行时放
  固定查询长度下的-7-档捕获宽度: 启动时录、运行时放
  这一轮回放哪一张图五条判据: 这一轮回放哪一张图：运行期判据与跨组对齐
  投机解码怎样选图对齐并刷新缓冲: 这一轮回放哪一张图：运行期判据与跨组对齐
  常见误解: 尺寸参数互斥流资源上限与关图排查
  生产边界与防坑速查表: 尺寸参数互斥流资源上限与关图排查
aliases:
  - ACL Graph
  - ACLGraphWrapper
  - AscendCompiler
  - 图模式
  - graph mode
  - piecewise
  - 分段回放
  - 整趟回放
  - xlite
  - 单算子模式
  - eager 模式
  - 捕获
  - 回放
  - compilation_config
  - compilation-config
  - cudagraph_mode
  - cudagraph-mode
  - cudagraph_capture_sizes
  - cudagraph-capture-sizes
  - max_cudagraph_capture_size
  - max-cudagraph-capture-size
  - enforce_eager
  - enforce-eager
  - FX
  - FX 图
  - FX 计算图
  - torch.fx
chapters:
  - '16'
order: 30
sources:
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L51-L186'
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L923-L942'
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L1321-L1364'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L2397-L2505'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/cudagraph_utils.py#L558-L634'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/aclgraph_utils.py#L206-L243'
  - 'vllm@62d4bc3c:docs/design/torch_compile.md#L1-L285'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L236-L251'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1664-L1753'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2299-L2345'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/acl_graph.py#L161-L325'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L160-L322'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1067-L1149'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L125-L170'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/aclgraph_utils.py#L84-L125'
  - >-
    vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L327-L366
  - >-
    raw:sha256-1712389442d21bfb50f706ff10fe425cea58299399b6592e6c9980469daa4935.md#L1-L1556
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/breakable_aclgraph.py#L38-L93'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1073-L1076'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/static_kernel.py#L20-L98'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L682-L697'
  - 'vllm@62d4bc3c:vllm/compilation/breakable_cudagraph.py#L53-L126'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L105-L149'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L363-L388'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1567-L1586'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/aclgraph_utils.py#L126-L204'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/aclgraph_utils.py#L285-L303'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1642-L1663'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1376-L1456'
  - 'vllm@62d4bc3c:vllm/v1/worker/utils.py#L985-L1003'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/dp_utils.py#L181-L353'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: npu-model-runner
    kind: builds-on
    note: Runner 决定本轮张量、模式与描述符
  - to: kv-cache-memory-profiling
    kind: builds-on
    note: 图捕获发生在物理 KV 缓存池分配之后，所需显存由预算外 1−u 余量支付
  - to: ops-and-kernels
    kind: builds-on
    note: 先理解算子和设备任务的提交
  - to: device-memory
    kind: builds-on
    note: 图捕获的显存代价依赖设备内存预算与分配顺序：先分配 KV 缓存，再捕获图，图资源由预算外余量支付
contradicts: []
updated: "2026-12-28"
origin: gap
rawSources:
  - >-
    raw/sha256-1712389442d21bfb50f706ff10fe425cea58299399b6592e6c9980469daa4935.md
  - >-
    raw/sha256-3b5bac3a790ea99db247b1de46a2cd8da894676ac44df2e140fa73e7532151f3.md
---

**graph mode（图模式）** 把一段前向计算中「Host（CPU 侧推理进程）把任务交给设备」的动作按次序录成一张图；之后符合回放条件的一轮，Host 只需一次提交就让设备照录好的次序重跑这一段。它减少主机侧重复下发，不减少模型运算量，补齐多出来的空位也会参与计算。

## 同一串任务，为什么要一轮一轮重复提交

模型结构定下来之后，真正跑起来的是一长串设备任务：每一层的矩阵乘、归一化、注意力与前馈网络，都要由 Host 逐个交给 NPU，告诉它算什么、数据在什么地址。这种逐算子下发的方式叫 **eager（即时逐算子执行）**。逐个提交不等于每次都傻等设备算完：异步下发时 Host 可以继续往队列里塞下一个任务，设备按依赖流水执行；图模式进一步减少的是这几百次重复下发动作本身。

**decode（逐词生成阶段）** 每轮只处理少量新位置，却仍要走完模型的全部几十层。矩阵乘行数变小后，单算子计算时间缩短，Host 下发任务的固定开销往往会浮出水面。更关键的是，这几百次提交在每一轮几乎一模一样——层数没变、算子种类没变、次序没变，变的只是张量里的数值、位置编号和缓存块表。

```wiki-diagram
file: graph-mode-record-replay
```

因此办法很直接：启动期先按固定宽度空跑一遍，把整串任务的次序与读写地址记下来（叫**捕获**）；运行期满足条件的一轮只提交一次，让设备按记录重跑（叫**回放**）。

不过，回放绝不是「本轮总 token（词元）数一样就自动触发」，还要跨过两道检查。先由配置与上游分派器定下本轮运行模式与**批次描述符（`BatchExecutionDescriptor`）**——记录补齐后的 token 数、请求数、是否整齐 decode 以及低秩适配器（LoRA）状态等——再交给图包装器核对：若模式为 `NONE`（不启用图）或与包装器负责的模式不符，就直接透传调用原函数；模式匹配时才按完整描述符查找图条目，正常启动预先捕获所选形状。「一次提交」也只覆盖包装器包住的范围（整图包住整段模型，分段图只包住切分后的各个非注意力子段）。

## 录下来的是执行次序，不是结果

初学这一层最容易看反的一点是：**图里存的不是上次算出来的数，而是「先做什么、后做什么、各自读写哪块地址」**。所以回放时结果照样会随输入变化——每轮把新输入写进那几块固定地址，设备按原次序重算一遍，产出本轮结果。

一张图也不对应一条请求。一条请求会跨越多轮 decode，每一轮又同时拼着多条请求；图对应的是**某一组模式与批次描述符匹配的一轮**，与单条请求边界无关。真正落到执行上的是三个不同动作，常被一起叫作「图」，却各管一件事：

| 动作 | 处理的对象 | 改变或保留什么 |
| --- | --- | --- |
| 编译与图改写 | 运算表示、形状约束、算子之间的连线 | 在保持计算语义的前提下拆开或融合运算、替换实现；数值精度仍须验证 |
| 捕获 | 一段受支持的设备任务序列及其依赖 | 只记录可复用的执行次序与地址，不改算什么 |
| 回放 | 已录好的图 + 本轮写入固定缓冲的数据 | 按记录重算，得到本轮结果 |

算子融合（把几个小运算合并成一个）与图回放可以同时开，但两者互不替代：前者减少算子个数，后者减少提交次数。本页讲图模式分层与分派，编译期算子融合详见[编译图融合](npugraph-ex.md)。

## 省的是提交次数，代价却要单独付

decode 阶段形状高度重复，录一次能复放成千上万次，是线上最主要的图模式受益区。**prefill（预填充提示词阶段）** 宽度变化大，需要权衡补齐浪费与捕获覆盖；支持混合批的档位也能捕获它，净收益取决于实际批次分布。图模式的四笔代价都写在另一侧：

- **启动时间**：每个要录的宽度都要在启动期真跑一遍空批次，档位越多，冷启动越久。
- **显存**：录好的图与工作区占用设备显存，由键值缓存（[KV cache](kv-cache.md)）预算外的 `1 - u` 余量支付，具体占多少看启动日志。
- **形状补齐**：只录了有限档位，真实批次须向上垫齐到最近的一档，垫出的空位照样占计算。
- **固定地址约束**：图绑定录制时的固定地址，本轮数据必须原地写进同一批缓冲；做不到就无法回放。

反过来也不能把 eager 说成「万能」：它同样受设备、算子实现和形状支持范围约束，只是不要求与录制时一致。两种方式谁更快必须同环境实测（`Qwen3-8B` 在 910B3 上的真机图显存与启动耗时见 [Ascend 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）。

## 录多少：NONE、PIECEWISE、FULL 和两个组合档

按「一趟前向录多少」分为三档：

- **`NONE`**：不录也不放，全程逐算子提交，即 eager。
- **`PIECEWISE`（分段）**：按「切分算子」清单（`splitting_ops`）把一趟前向切成若干子段分别录图，切口处的算子每轮照常逐个提交。上游默认清单包含常规注意力、状态空间模型（Mamba）递推与短卷积等状态算子，昇腾在此基础上追加多头潜在注意力（MLA）和稀疏注意力入口——默认切口落在注意力与状态层处是配置清单决定的，不代表注意力天生不能进图。
- **`FULL`（整趟）**：整个目标范围录成一张整图，要求范围内每步都满足捕获约束。昇腾选纯整图档位时会把 `splitting_ops` 清空，不再分段。

需要区分**捕获范围**与**编译结构**。**FX 图**（`torch.fx` 函数级计算图）是 `torch.compile` 表示算子及依赖的中间图，昇腾按档位走两条编译与捕获路线：

- **普通分段**。`PIECEWISE` 与 `FULL_AND_PIECEWISE` 要求 `VLLM_COMPILE`。平台追加 MLA、DSA、GLM KDA 等切点，保留用户的 `ascend_compilation_config`。开启 `npugraph_ex` 时按段编译，`force_eager` 让段内 FX 计算在捕获前以即时方式执行。
- **纯整图分支（`FULL` / `FULL_DECODE_ONLY`）**：主动清空 `splitting_ops = []`。编译后端 `AscendCompiler` 再查 `enable_npugraph_ex`：默认 `True` 时走 `npugraph_ex_compile` 做整图融合，显式设 `False` 时仍交本地 `fusion_pass_compile`。

还有一种切法。**Breakable ACLGraph 把断点留到运行时**。例如遇到需要即时执行的操作，先结束当前录制，保留该操作的调用，再继续录下一段。回放时按原次序穿插执行。平台在设置 FX 切点前返回，`ascend_config.py` 关闭外部图编译开关，静态核与超核仍可在预热时准备。超核要求静态核，静态核可以独立于外部 FX 编译。具体约束见 [编译图融合](npugraph-ex.md)。

`worker/v2/aclgraph_utils.py` 的 `ModelAclGraphManager` 管理主模型图，草拟器有自己的捕获上下文。比较主模型和投机草稿的回放次数时，要分别核对两者的图描述符。

下面这张对照图把编译期 FX 切分与运行期五档分派放在同一视图里（特别区分 `FULL` 在后端支持时混合批也整图回放，而 `FULL_DECODE_ONLY` 混入 prefill 即退回 eager）：

```wiki-diagram
file: graph-mode-layer-fig-fx-split
```

两个组合档的语义如下：`FULL_DECODE_ONLY` 表示整齐 decode 轮用 `FULL`、其余轮用 `NONE`；`FULL_AND_PIECEWISE` 表示整齐 decode 轮用 `FULL`、混合轮用 `PIECEWISE`，它也是默认优化档 `O2` 在进入平台与注意力后端兼容降级前的初始预设。

## 包装器内部：透传、回放还是现录

单卡模型运行器（Runner）与上游分派器定下本轮运行模式与批次描述符后，才轮到管捕获和回放的包装层——昇腾上的实现叫 [ACL Graph](acl-graph.md)（`ACLGraphWrapper`）。整图路径将它包在整个模型外面，分段路径则包在切分后的各个子图外面；它自己不判断这一轮该不该用图，只按收到的模式和描述符做三件事：

```wiki-diagram
file: graph-mode-wrapper-flow
```

运行时，`CudaGraphManager.dispatch` 从已捕获的候选描述符中查找。没有兼容档位就返回即时执行描述符。例如同样是 16 个位置，16 条单词请求和 1 条长提示词可能走不同路径。不能从一次未命中推断服务会当场补录。

## 回放之前，必须先把数据写对

图记住的是次序和地址，不是内容。回放前外部调用方必须把本轮有效数据写进录制时用的那几块固定地址；包装器假定数据已就绪。调试日志级别（`VLLM_LOGGING_LEVEL=DEBUG`）下，包装器只核对直接放在位置参数里的 `Tensor` 指针地址，不递归检查嵌套结构，也不检查张量内容。

每轮更新请求位置、已算长度与[块表](block-table.md)，模型据此构建注意力元数据。V2 主模型回放整图时，图管理器先选后端。支持可更新图时，先解析任务参数，再提交回放，随后在更新流上改写任务。另一条路径在回放后调用 `update_full_graph_params`，由后端完成更新。主机提交顺序和设备真正读取参数的时刻要分开看，详见 [ACL Graph](acl-graph.md)。

## 启动时录、运行时放

启动的最后一段专门用来热身和录图：先跑空批次热身，再把要录的宽度从大到小逐个空跑并录下来。**等第一条请求进来时，所有候选图早就录完了。**

以 `v0.34.0` 标准稠密模型 **`Qwen3-8B`**（36 层分组查询注意力 GQA，未开投机解码与序列并行，单请求 decode 查询宽度 $q = 1$）在默认优化档 `O2` 下启动为例：

- **默认档位**：`O2` 初始预设为 `FULL_AND_PIECEWISE`（无特殊降级时保持该档位），整齐纯 decode 批整图回放（`FULL`），混入 prefill 的批次按切分算子分段回放（`PIECEWISE`）。若显式传 `FULL_DECODE_ONLY`，纯 decode 走整图并默认开启 `npugraph_ex` 融合，混合批直接退回 eager。
- **自动 35 档捕获尺寸**：统一表、统一上限和分项尺寸均未设置时，Ascend 先按并发上限（如 `max_num_seqs = 256`）注入初始上限 $\min(256 \times 1,\, 512) = 256$，生成 `1, 2, 4` 以及 `8, 16, ..., 248, 256` 共 35 档捕获宽度，从 `256` 倒序录到 `1`。运行期若来了 10 条纯 decode 请求（共 10 个 token），分派器会向上垫齐到 `16` 那一档回放。

`prefill_cudagraph_capture_token_sizes` 按提示词位置数列档，`decode_cudagraph_capture_request_sizes` 按解码请求数列档。显式给出任一分项表或对应上限，平台就跳过精简上限注入。自动路径会把 `reduced_cg_cap` 截到单步预算内，补回等步长网格遗漏的上限，再同步重建两张分项表。

常被当成排查第一刀的**强制 eager（`--enforce-eager`）**关掉的不止录图：上游见到它就会把编译模式和图档位一起置为 `NONE`，昇腾平台也顺手关闭编译后端与 `npugraph_ex`。因此「开了强制 eager 问题消失」只能把范围缩小到「编译 + 融合 + 录图 + 补齐」整条链，不能直接断定是录图惹的祸；需要按同输入逐项对比图档位、编译后端与融合开关。

## 这一轮回放哪一张图：运行期判据与跨组对齐

配置里开了图模式、启动期录完了图、运行期某一轮真的触发回放，是三件不同的事。运行期每一轮进入前向之前，Runner 与分派器会按序核对多条判据（以 `FULL_DECODE_ONLY` 等宽纯 decode / 投机解码路径为例，设单请求每步占 $q = 1 + k_{\text{draft}}$ 个位置、最大捕获宽为 $T_{\max}$）：

1. **先看整批能否按解码处理。** 运行器用已算提示词数与预填充长度判断是否还在算提示词。未启用 PCP 时有一个例外。若已经有历史，且扣除草稿后只增加一个提示词位置，这条请求也可参加解码图匹配。例如 129 个位置已命中 128 个缓存位置，剩下一个仍从提示词取数。PCP 有自己的分片判断。
2. **再看是否等宽。** 用本轮最长查询长度乘以请求数。如果等于总位置数，说明所有请求等宽。普通解码宽度是 1，带 $k$ 个候选的等宽验证是 $1+k$。图管理器先按实际查询宽度找能容纳本批的解码图，再查按位置数索引的兼容候选。
3. **本轮总 token 数不超过最大捕获宽度 $T_{\max}$**，且与已捕获条目的完整描述符（含请求数、是否整齐 decode、LoRA 状态）匹配。
4. **跨数据并行（[DP 组](data-parallel.md)）对齐**：多 DP 组之间交换批次宽度与运行模式，模式按枚举序 `NONE < PIECEWISE < FULL` 取较低值——只要有一组混入 prefill 跌到 `NONE`，其余 DP 组该轮也一起退回 eager（补齐与空闲组陪跑开销见[并发请求](concurrent-requests.md#进入第-4-站之前宽度先按自己补再按对面补)）。

因此**两轮 token 总数相同，不等于回放同一张图**：例如总宽 64 的两批里，64 条纯 decode 命中 64 档整图，而包含一条多位置 prefill 的 64 宽在 `FULL_DECODE_ONLY` 下直接走 eager 且不按图尺寸补齐。双机 16 卡异构模型 `GLM-5.3-Flash` 的 `FULL_DECODE_ONLY` 7 档宽度（`4..128`）、五条等宽投机判据与稀疏 MLA / KDA 持久缓冲原地刷新实录见[GLM 昇腾运行时分册](glm-5-3-flash-ascend-runtime.md#持久缓冲刷新aclgraph-分档捕获与-npugraph_ex-图融合)。

## 旁边的另外两条路：一条默认开着，一条默认关着

**编译期优化（`npugraph_ex`）与 `torch.compile` 分段图、`ACL Graph` 构成三层分工：**

- **最上层（上游 `torch.compile` 分段图框架）**：分段模式下按 `splitting_ops` 切开 FX 图；昇腾纯整图档位（`FULL` / `FULL_DECODE_ONLY`）主动清空 `splitting_ops`。
- **中间层**。`AscendCompiler` 按外部开关选择 `npugraph_ex_compile` 或本地 `fusion_pass_compile`。外部编译遇到 `ImportError` 有 TorchAir 兼容分支。普通分段保留开关，`NONE` 会关闭三项优化，Breakable ACLGraph 则绕开编译期切点。
- **最底层（[ACL Graph](acl-graph.md)）**：将最终定型的算子序列按固定宽度录成静态图并整串回放。

可选的 **Xlite** 是面向低时延的图运行时，默认关闭。开启后，平台把原生解码模式设为 `NONE`。Xlite 的 decode-only 模式保留原配置的混合批模式，full 模式则将混合批也设为 `NONE`。Xlite 能接下多少位置，还要看单独的预算。

```wiki-diagram
file: graph-mode-layer-fig-xlite-stack
```

### Xlite 的名字叫 decode-only，为什么也可能执行小 prefill

按官方图模式指南，Xlite 按本步跨 DP rank 的**最大 token 数**与预分配预算比较：预算内交 Xlite runtime，超出则退回原生执行路径（是否回放 ACL 图由原生配置决定）：

| Xlite 模式 | 对齐前的预算 | 哪些批可进入 |
| --- | --- | --- |
| decode-only（`full_mode = false`） | `min(max_num_batched_tokens, max_num_seqs × (1 + num_speculative_tokens))` | 预算内的 decode，以及装得下的小 prefill / 混合批 |
| full（`full_mode = true`） | `max_num_batched_tokens` | 预算内的 prefill、decode 和混合批 |

两种模式都把上表结果**向上补齐到张量并行（TP）整数倍**作为实际预算。例如 `max_num_seqs = 32`、3 个投机候选、`max_num_batched_tokens >= 128` 且 `TP = 8` 时，decode-only 预算为 128：两个 DP rank 分别有 80 与 120 时按最大值 120 判定并进入（含 prefill 也不排除）；某 rank 达 160 则超预算退回原生。它限制的是**本步位置数**，不是上下文总长，也不是跨 DP 总和。Xlite 按模型架构名（`architectures`）注册支持范围（覆盖 Llama/Qwen 稠密与 MoE/VL、DeepSeek 等），且 full 模式工作区更大、无投机时官方示例建议关闭原生 ACL 图捕获以省显存。

## 尺寸参数互斥、流资源上限与关图排查

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与处置方式 |
| --- | --- | --- |
| **同一尺寸字段既写在独立 CLI 又写在 `--compilation-config` 中报错** | `EngineArgs` 视二者严格互斥，即使值完全相同也抛含 `mutually exclusive` 的 `ValueError` | `--cudagraph-capture-sizes` / `--max-cudagraph-capture-size` 与 `-cc` 内同名字段二选一 |
| **同时传了显式捕获表与 `max_cudagraph_capture_size` 却启动报错** | 显式表经 `max_num_batched_tokens` 过滤、去重及序列并行（SP）筛选后，最大值必须严格等于显式上限 | 仅传捕获表让系统自动派生上限，或按过滤后的有效最大值对齐上限 |
| **捕获期报流资源不足或旧 HDK `Alloc sq cq fail`** | 包装层识别 `Insufficient_Stream_Resources`、`207008`+`stream resource` 及旧 **HDK**（昇腾驱动与固件包）的 `Alloc sq cq fail`（**SQ/CQ**，任务提交与完成队列分配失败）后重抛提示 | 缩减捕获档位、调低上限或改用 `FULL_DECODE_ONLY`，并核对 HDK（25.5.1+）/ CANN 配套 |
| **开了 `VLLM_LOGGING_LEVEL=DEBUG` 回放断言失败或时延飙升** | 包装器每步遍历直接位置参数中的 `Tensor` 核对 `data_ptr()`，地址变动直接触发断言并增加每步 Host 开销 | 检查调用方是否更换了固定输入缓冲；生产环境切回 `INFO` 级别 |
| **关图后外部编译也消失** | `NONE` 会同步关闭三项优化 | 需要单独对照时固定图模式，只改变编译开关 |
| **开启图模式时传空捕获表或 `0` 上限试图关图** | 启用图时显式空列表或 `<= 0` 上限会触发配置断言失败 | 关图请使用 `--enforce-eager` 或 `-cc.cudagraph_mode=NONE` |

## 对照源码

### 怎么开

- **五个核心入口**：`compilation_config`（CLI `--compilation-config` / `-cc`，支持点号写法如 `-cc.cudagraph_mode=FULL_DECODE_ONLY`）承载 `cudagraph_mode`（`NONE` / `PIECEWISE` / `FULL` / `FULL_DECODE_ONLY` / `FULL_AND_PIECEWISE`）、`cudagraph_capture_sizes` 与 `max_cudagraph_capture_size`；`enforce_eager` 为总开关，为真时同时把编译与图档位设为 `NONE` [C1]。
- **默认值与自动尺寸派生**：优化档 `O0 / O1 / O2 / O3` 依次预设 `NONE / PIECEWISE / FULL_AND_PIECEWISE / FULL_AND_PIECEWISE`（默认 `O2`）。未传尺寸表与上限时，Ascend 提前注入 `min(N × q, 512)` 作为初始上限（去掉上游 `×2` 放大），再经上游 `max_num_batched_tokens` 截断、生成 `1, 2, 4, 8, 16, ...` 档位表，并在整趟 decode 加投机路径下向上对齐到 `q`（或与 `TP` 兼容的倍数）[C4][C10]。
- **平台接入点与 Xlite**：`NPUPlatform` 声明 `simple_compile_backend = "eager"`，通过 `get_compile_backend()` 返回 `AscendCompiler`、通过 `get_static_graph_wrapper_cls()` 返回 `ACLGraphWrapper`；`_setup_compile_backend` 决定分段 `splitting_ops` 与 `npugraph_ex` 留存 [C9]。平台返回的编译器和包装器见 [C24]。Xlite 通过 `additional_config` 的 `{"xlite_graph_config":{"enabled":true,"full_mode":false}}` 开启 [S16]，原生图模式的调整见 [C25]。

### 会报什么错

- **配置互斥与一致性**：独立 CLI 选项与 `compilation_config` 同时给出同一尺寸字段抛 `ValueError`；启用图时显式空表或非正上限触发断言；过滤后有效表最大值与显式上限不等抛 `ValueError` [C3]。
- 目标模型与草拟器 `speculator` 的捕获入口见 [C6][C27]，整图回放与侧流更新见 [C26]。流资源不足与旧 HDK 的 `Alloc sq cq fail` 处理见 [C11]。

### 开销和什么时候别开

- 启动期每个捕获宽度都要空跑录制一次，耗时与图显存以启动日志为准；运行期补齐空位照样占计算，混合批占主导或批宽高度分散时须同负载对比 eager 与图模式收益 [D]。

### 源码位置

- 分项尺寸重算见 [C28]。按 `gather_batch_req_state`、`get_uniform_decode_token_count`、`dispatch_cg_and_sync_dp` 的顺序核对解码资格、等宽条件和跨组分派（来源 29–31）。
- 上游 `CudaGraphManager.dispatch` 的候选顺序见 [C5]，编译设计文档见 [S7]。
- 编译器和 Worker 预热见 [C12][C13]。可断图选择、运行时捕获与外部开关见 [C15][C18][C19]。
- **推导与待核边界**：`Qwen3-8B` 默认 `max_num_seqs = 256` 推导出的 35 档捕获表与 Xlite 128/160 预算算例由源码公式静态推导 [D]；具体模型的真实回放命中率、补齐浪费比例与端到端加速比须由目标负载实测核定 [I]。
