---
id: graph-mode-layer
title: graph mode：录一次执行次序，之后整串回放
type: feature
summary: >-
  从主机 CPU 逐算子提交任务讲起，说明图模式（graph mode）录下的是执行次序与地址而非计算结果；以 v0.30.0 标准 Qwen3-8B 分段/整图预设与自动 35 档捕获宽度走通编译改写、图捕获、运行期回放判据、持久缓冲刷新与 Xlite 旁路。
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
  - 'vllm@ced6857a:vllm/config/compilation.py#L50-L110'
  - 'vllm@ced6857a:vllm/config/compilation.py#L770-L786'
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L1321-L1364'
  - 'vllm@ced6857a:vllm/config/vllm.py#L2213-L2367'
  - 'vllm@ced6857a:vllm/v1/cudagraph_dispatcher.py#L166-L320'
  - 'vllm@ced6857a:vllm/compilation/monitor.py#L85-L104'
  - 'vllm@ced6857a:docs/design/torch_compile.md#L1-L261'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L236-L251'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1249-L1378'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1512-L1547'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/acl_graph.py#L156-L319'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/compiler_interface.py#L175-L340'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L875-L955'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L112-L170'
  - 'vllm-ascend@c09d3e20:vllm_ascend/spec_decode/llm_base_proposer.py#L240-L260'
  - >-
    https://github.com/vllm-project/vllm-ascend/blob/921ccc52c6d8c9864190b981792318a489aeadf4/docs/source/user_guide/feature_guide/graph_mode.md
  - >-
    raw:sha256-1712389442d21bfb50f706ff10fe425cea58299399b6592e6c9980469daa4935.md#L1-L1556
verified:
  - releases/v0.30.0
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
updated: '2026-12-02'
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

不过，回放绝不是「本轮总 token（词元）数一样就自动触发」，还要跨过两道检查。先由配置与上游分派器定下本轮运行模式与**批次描述符（`BatchDescriptor`）**——记录补齐后的 token 数、请求数、是否整齐 decode 以及低秩适配器（LoRA）状态等——再交给图包装器核对：若模式为 `NONE`（不启用图）或与包装器负责的模式不符，就直接透传调用原函数；模式匹配时才按完整描述符查找图条目，且只在启动期合法捕获窗口内录制新条目。「一次提交」也只覆盖包装器包住的范围（整图包住整段模型，分段图只包住切分后的各个非注意力子段）。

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

- **分段分支（`PIECEWISE` / `FULL_AND_PIECEWISE`）**：调用上游切分配置并追加 `vllm::mla_forward`、`vllm::dsa_forward`（**DSA**，动态稀疏注意力）、`vllm::minimax_m3_fused_sparse_forward` 等切点，把 FX 图切成多段；在 `v0.30.0` 主基线（及 `v0.32.0rc`）中会同步关闭扩展图编译器 `npugraph_ex`、静态核与超核，改走本地融合编译（`fusion_pass_compile`），每段子图各包一层 `ACLGraphWrapper`（`v0.34.0` / `main` 已取消普通分段图的静默清零，改为逐段保留 `npugraph_ex` 编译，详见文末「对照源码 · [版本差异](#版本差异)」）。
- **纯整图分支（`FULL` / `FULL_DECODE_ONLY`）**：主动清空 `splitting_ops = []`。编译后端 `AscendCompiler` 再查 `enable_npugraph_ex`：默认 `True` 时走 `npugraph_ex_compile` 做整图融合，显式设 `False` 时仍交本地 `fusion_pass_compile`；最终在整段模型外包一层 `ACLGraphWrapper` 整趟捕获。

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

值得单独记住最后一个分支：**服务期遇到没录过的形状，不会临时补录**。捕获只在启动期合法捕获窗口内允许，窗口之外触发捕获会被合法性检查直接拒绝。正常路径下分派器只会交出已经录过的描述符，因此排查「为什么这一轮没走图」，要查上游分派器怎么给本轮定模式和描述符，而不是查包装层。

## 回放之前，必须先把数据写对

图记住的是次序和地址，不是内容。回放前外部调用方必须把本轮有效数据写进录制时用的那几块固定地址；包装器假定数据已就绪。调试日志级别（`VLLM_LOGGING_LEVEL=DEBUG`）下，包装器只核对直接放在位置参数里的 `Tensor` 指针地址，不递归检查嵌套结构，也不检查张量内容。

每轮都会变、必须同步更新的数据包括：请求位置、已算长度、[block table](block-table.md)（记录 KV 存放在哪些物理块的表）以及注意力后端元数据。对于标准通用注意力，Runner 通过侧流可更新图路径在回放期刷新注意力入参（默认非 **ENPU**［昇腾增强型图回放模式］路径中该调用写在模型调用之后，靠图内事件保序，ENPU 路径才移到之前）；而使用稀疏注意力或线性状态压缩的后端不走通用侧流入口，改由各后端直接在持久设备缓冲上原地刷新。

## 启动时录、运行时放

启动的最后一段专门用来热身和录图：先跑空批次热身，再把要录的宽度从大到小逐个空跑并录下来。**等第一条请求进来时，所有候选图早就录完了。**

以 `v0.30.0` 标准稠密模型 **`Qwen3-8B`**（36 层分组查询注意力 GQA，未开投机解码与序列并行，单请求 decode 查询宽度 $q = 1$）在默认优化档 `O2` 下启动为例：

- **默认档位**：`O2` 初始预设为 `FULL_AND_PIECEWISE`（无特殊降级时保持该档位），整齐纯 decode 批整图回放（`FULL`），混入 prefill 的批次按切分算子分段回放（`PIECEWISE`）。若显式传 `FULL_DECODE_ONLY`，纯 decode 走整图并默认开启 `npugraph_ex` 融合，混合批直接退回 eager。
- **自动 35 档捕获尺寸**：未手写捕获表与上限时，Ascend 先按并发上限（如 `max_num_seqs = 256`）注入初始上限 $\min(256 \times 1,\, 512) = 256$，生成 `1, 2, 4` 以及 `8, 16, ..., 248, 256` 共 35 档捕获宽度，从 `256` 倒序录到 `1`。运行期若来了 10 条纯 decode 请求（共 10 个 token），分派器会向上垫齐到 `16` 那一档回放。

常被当成排查第一刀的**强制 eager（`--enforce-eager`）**关掉的不止录图：上游见到它就会把编译模式和图档位一起置为 `NONE`，昇腾平台也顺手关闭编译后端与 `npugraph_ex`。因此「开了强制 eager 问题消失」只能把范围缩小到「编译 + 融合 + 录图 + 补齐」整条链，不能直接断定是录图惹的祸；需要按同输入逐项对比图档位、编译后端与融合开关。

## 这一轮回放哪一张图：运行期判据与跨组对齐

配置里开了图模式、启动期录完了图、运行期某一轮真的触发回放，是三件不同的事。运行期每一轮进入前向之前，Runner 与分派器会按序核对多条判据（以 `FULL_DECODE_ONLY` 等宽纯 decode / 投机解码路径为例，设单请求每步占 $q = 1 + k_{\text{draft}}$ 个位置、最大捕获宽为 $T_{\max}$）：

1. **满足 `uniform_decode` 输入形态**：各条请求已有历史进度（`num_computed > 0`）且查询宽度一致（如无投机时每条本步仅算 1 个位置）。注意这是**输入形态判定**而非严格“提示词已算完”判定——例如 129 token 提示词命中 128 token 前缀缓存、仅剩 1 个未算 token 时，同样满足 `num_computed > 0` 且查询宽为 1，可进入 `uniform_decode` 整图（而投机解码等需要严格区分是否已进 Decode 的路径，另按 `num_computed >= num_prompt_tokens` 核对，见[准备输入](prepare-inputs-flow.md#再给这一步贴一个形态标签)）。
2. **本轮最宽请求恰好为 $q$ 且总 token 数等于 $q \times \text{请求数}$**：两条合起来确保每条请求查询长度严格一致（无投机时 $q = 1$）。
3. **本轮总 token 数不超过最大捕获宽度 $T_{\max}$**，且与已捕获条目的完整描述符（含请求数、是否整齐 decode、LoRA 状态）匹配。
4. **跨数据并行（[DP 组](data-parallel.md)）对齐**：多 DP 组之间交换批次宽度与运行模式，模式按枚举序 `NONE < PIECEWISE < FULL` 取较低值——只要有一组混入 prefill 跌到 `NONE`，其余 DP 组该轮也一起退回 eager（补齐与空闲组陪跑开销见[并发请求](concurrent-requests.md#进入第-4-站之前宽度先按自己补再按对面补)）。

因此**两轮 token 总数相同，不等于回放同一张图**：例如总宽 64 的两批里，64 条纯 decode 命中 64 档整图，而混入 prefill 凑出的 64 宽在 `FULL_DECODE_ONLY` 下直接走 eager 且不按图尺寸补齐。双机 16 卡异构模型 `GLM-5.3-Flash` 的 `FULL_DECODE_ONLY` 7 档宽度（`4..128`）、五条等宽投机判据与稀疏 MLA / KDA 持久缓冲原地刷新实录见[GLM 昇腾运行时分册](glm-5-3-flash-ascend-runtime.md#持久缓冲刷新aclgraph-分档捕获与-npugraph_ex-图融合)。

## 旁边的另外两条路：一条默认开着，一条默认关着

**编译期优化（`npugraph_ex`）与 `torch.compile` 分段图、`ACL Graph` 构成三层分工：**

- **最上层（上游 `torch.compile` 分段图框架）**：分段模式下按 `splitting_ops` 切开 FX 图；昇腾纯整图档位（`FULL` / `FULL_DECODE_ONLY`）主动清空 `splitting_ops`。
- **中间层（昇腾编译后端 `AscendCompiler`）**：`NPUPlatform` 虽将 `simple_compile_backend` 设为 `"eager"` 以关闭上游默认编译路径，但实际通过 `AscendCompiler` 与 `ACLGraphWrapper` 接管编译与图回放——开启 `enable_npugraph_ex` 时走 `npugraph_ex` 做图融合；关闭时走本地融合管理器 `fusion_pass_compile`；`v0.30.0` / `v0.32.0rc` 下 `NONE` 与分段模式会主动把 `npugraph_ex` 置假（`v0.34.0` / `main` 普通分段模式改为保留，仅 `NONE`、不支持硬件或可断图关闭）。**torchair**（昇腾图引擎 GE 的 PyTorch 前端）仅在 `npugraph_ex` 导入、适配或编译的 `try` 块抛出 `ImportError` 时作为兼容退路，其他运行时异常不会通过它降级。
- **最底层（[ACL Graph](acl-graph.md)）**：将最终定型的算子序列按固定宽度录成静态图并整串回放。

旁路 **xlite**（昇腾轻量级低时延图运行时）默认关闭，需在额外配置中单独开启；开启后平台会把主模型原生图档位降到 `FULL_DECODE_ONLY` 或关闭原生捕获：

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

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.30.0` 主基线） | 排查顺序与处置方式 |
| --- | --- | --- |
| **同一尺寸字段既写在独立 CLI 又写在 `--compilation-config` 中报错** | `EngineArgs` 视二者严格互斥，即使值完全相同也抛含 `mutually exclusive` 的 `ValueError` | `--cudagraph-capture-sizes` / `--max-cudagraph-capture-size` 与 `-cc` 内同名字段二选一 |
| **同时传了显式捕获表与 `max_cudagraph_capture_size` 却启动报错** | 显式表经 `max_num_batched_tokens` 过滤、去重及序列并行（SP）筛选后，最大值必须严格等于显式上限 | 仅传捕获表让系统自动派生上限，或按过滤后的有效最大值对齐上限 |
| **捕获期报流资源不足或旧 HDK `Alloc sq cq fail`** | 包装层识别 `Insufficient_Stream_Resources`、`207008`+`stream resource` 及旧 **HDK**（昇腾驱动与固件包）的 `Alloc sq cq fail`（**SQ/CQ**，任务提交与完成队列分配失败）后重抛提示 | 缩减捕获档位、调低上限或改用 `FULL_DECODE_ONLY`，并核对 HDK（25.5.1+）/ CANN 配套 |
| **开了 `VLLM_LOGGING_LEVEL=DEBUG` 回放断言失败或时延飙升** | 包装器每步遍历直接位置参数中的 `Tensor` 核对 `data_ptr()`，地址变动直接触发断言并增加每步 Host 开销 | 检查调用方是否更换了固定输入缓冲；生产环境切回 `INFO` 级别 |
| **以为把图档位设为 `NONE` 就能保留编译期融合做单变量实验** | 昇腾 `_setup_compile_backend` 在 `cudagraph_mode == NONE` 时同步关闭编译模式与 `npugraph_ex`（`v0.30.0` / `v0.32.0rc` 分段模式也会静默关 `npugraph_ex`；`v0.34.0+` 普通分段图保留） | 区分图档位、编译后端与单条融合开关，按变量隔离对照（见[编译图融合](npugraph-ex.md)） |
| **开启图模式时传空捕获表或 `0` 上限试图关图** | 启用图时显式空列表或 `<= 0` 上限会触发配置断言失败 | 关图请使用 `--enforce-eager` 或 `-cc.cudagraph_mode=NONE` |

## 对照源码

### 怎么开

- **五个核心入口**：`compilation_config`（CLI `--compilation-config` / `-cc`，支持点号写法如 `-cc.cudagraph_mode=FULL_DECODE_ONLY`）承载 `cudagraph_mode`（`NONE` / `PIECEWISE` / `FULL` / `FULL_DECODE_ONLY` / `FULL_AND_PIECEWISE`）、`cudagraph_capture_sizes` 与 `max_cudagraph_capture_size`；`enforce_eager` 为总开关，为真时同时把编译与图档位设为 `NONE` [C1]。
- **默认值与自动尺寸派生**：优化档 `O0 / O1 / O2 / O3` 依次预设 `NONE / PIECEWISE / FULL_AND_PIECEWISE / FULL_AND_PIECEWISE`（默认 `O2`）。未传尺寸表与上限时，Ascend 提前注入 `min(N × q, 512)` 作为初始上限（去掉上游 `×2` 放大），再经上游 `max_num_batched_tokens` 截断、生成 `1, 2, 4, 8, 16, ...` 档位表，并在整趟 decode 加投机路径下向上对齐到 `q`（或与 `TP` 兼容的倍数）[C4][C10]。
- **平台接入点与 Xlite**：`NPUPlatform` 声明 `simple_compile_backend = "eager"`，通过 `get_compile_backend()` 返回 `AscendCompiler`、通过 `get_static_graph_wrapper_cls()` 返回 `ACLGraphWrapper`；`_setup_compile_backend` 决定分段 `splitting_ops` 与 `npugraph_ex` 留存 [C9]。Xlite 通过 `additional_config` 的 `{"xlite_graph_config":{"enabled":true,"full_mode":false}}` 开启 [S16]。

### 会报什么错

- **配置互斥与一致性**：独立 CLI 选项与 `compilation_config` 同时给出同一尺寸字段抛 `ValueError`；启用图时显式空表或非正上限触发断言；过滤后有效表最大值与显式上限不等抛 `ValueError` [C3]。
- **捕获窗口与资源异常**：启动窗口之外触发捕获被 `validate_cudagraph_capturing_enabled` 拒绝并抛 `RuntimeError` [C6]；捕获期间出现流资源不足或旧 HDK `Alloc sq cq fail` 由 `ACLGraphWrapper` 重包装并提示缩小捕获尺寸 [C11]。

### 开销和什么时候别开

- 启动期每个捕获宽度都要空跑录制一次，耗时与图显存以启动日志为准；运行期补齐空位照样占计算，混合批占主导或批宽高度分散时须同负载对比 eager 与图模式收益 [D]。

### 源码位置

- **上游图档位、尺寸派生与分派（`vllm@ced6857a`）**：`CUDAGraphMode`、`set_splitting_ops_for_v1` 与配置校验见 `compilation.py`（来源 1–3），优化档预设与 `_set_cudagraph_sizes` 见 `vllm.py`（来源 4），`CudagraphDispatcher` 见 `cudagraph_dispatcher.py` [C5]，捕获窗口检查见 `monitor.py`（来源 6），编译设计母文见 `torch_compile.md` [S7]。
- **昇腾平台接入、包装器与编译器（`vllm-ascend@c09d3e20`）**：平台接入与 `_setup_compile_backend` / `_get_reduced_cg_cap` 见 `platform.py`（来源 8–10），`ACLGraphWrapper` 见 `acl_graph.py`（来源 11），`npugraph_ex_compile` / `fusion_pass_compile` 见 `compiler_interface.py`（来源 12），热身与捕获入口见 `worker.py`（来源 13），`AscendCompilationConfig` 与 MRV1 草稿器见 `ascend_config.py` / `llm_base_proposer.py`（来源 14–15），官方图模式指南与离线核验底稿见来源 16–17 [S17]。
- **推导与待核边界**：`Qwen3-8B` 默认 `max_num_seqs = 256` 推导出的 35 档捕获表与 Xlite 128/160 预算算例由源码公式静态推导 [D]；具体模型的真实回放命中率、补齐浪费比例与端到端加速比须由目标负载实测核定 [I]。
