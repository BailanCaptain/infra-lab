---
id: npugraph-ex
title: 编译图融合：把相邻两步合成一个算子，再分档复用执行
type: feature
legacyAnchors:
  放到-glm-双机mtp-验证那一步用上了哪些: 视觉编码器也能编译吗？
  复杂异构实战对照glm-双机-mtp-验证中的融合与边界: 视觉编码器也能编译吗？
  捕获档编译区间与融合命中怎样分别核对: 视觉编码器也能编译吗？
  为什么值得合中间张量也要写出再读回: 为什么值得合910b3-真机实证与中间张量访存开销
  为什么值得合910b3-真机实证与中间张量显存账: 为什么值得合910b3-真机实证与中间张量访存开销
  两条编译路径规则只注册一次应用的人不一样: 两条编译路径与四道门控：为什么默认开着却没生效？
  static-kernel-与-super-kernel为选定形状提前编译: static-kernel-与-super-kernel固定形状预编译黑名单与冷启动开销
  static-kernel-与-super-kernel固定形状预编译黑名单与冷启动账: static-kernel-与-super-kernel固定形状预编译黑名单与冷启动开销
  常见误解: 门控静默清零冷启动编译与报错排查
  生产边界与防坑速查表: 门控静默清零冷启动编译与报错排查
summary: >-
  编译器能把哪些相邻运算合起来？从一次显存往返讲到四类本地融合规则、分段与可断图、静态核的形状选择，以及怎样用日志和设备时间线核对实际收益。
aliases:
  - 编译期图融合
  - 图融合 pass
  - GraphFusionPassManager
  - enable_npugraph_ex
  - enable_static_kernel
  - enable_super_kernel
  - static kernel
  - super kernel
  - fuse_qknorm_rope
  - fuse_norm_quant
  - fuse_allreduce_rms
  - fuse_muls_add
  - 归一化量化融合
  - QK归一化旋转位置融合
  - 乘加融合
  - Ascend编译配置
  - ascend_compilation_config.fuse_muls_add
  - ascend_compilation_config.fuse_norm_quant
  - ascend_compilation_config.fuse_qknorm_rope
  - compile_mm_encoder
  - 编译缓存
  - TORCH_TRACE
  - tlparse
  - FX 图融合
  - Graph Engine
  - npugraph_ex
  - fusion_pass_compile
  - TorchAir
  - EZ3002
  - EZ3003
  - BackendCompilerFailed
  - Dynamo fullgraph
chapters:
  - '16'
order: 50
sources:
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L601-L613'
  - 'vllm@62d4bc3c:vllm/compilation/decorators.py#L405-L442'
  - 'vllm@62d4bc3c:vllm/compilation/piecewise_backend.py#L132-L153'
  - 'vllm@62d4bc3c:vllm/compilation/backends.py#L1068-L1117'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen2_5_vl.py#L466-L479'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3_vl.py#L446-L460'
  - 'vllm@62d4bc3c:docs/design/debug_vllm_compile.md#L1-L373'
  - 'vllm@62d4bc3c:docs/design/fusions.md#L1-L344'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L125-L170'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1664-L1753'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L43-L164'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L165-L315'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/graph_fusion_pass_manager.py#L52-L79'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/passes/base_pattern.py#L47-L76'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/passes/norm_quant_fusion_pass.py#L49-L91'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/passes/qknorm_rope_fusion_pass.py#L192-L293'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/passes/muls_add_pass.py#L29-L137'
  - 'vllm-ascend@4fdaeb39:tests/ut/test_ascend_config.py#L864-L885'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/fa3_v1.py#L56-L66'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/pcp_manager.py#L384-L387'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/acl_graph.py#L216-L259'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L262-L355'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L427-L549'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L178-L297'
  - >-
    https://github.com/meta-pytorch/tlparse/blob/98b8782b90f076f3d77a4a414316e3c8d0d127d4/README.md
  - >-
    raw:sha256-47f830dd90bb5d33379d0c67407ff01fee36bfbbcdd6d9c9b0e99f5d7a5bd3a7.md#L1-L930
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L260-L292
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/breakable_aclgraph.py#L38-L93'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1073-L1076'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/static_kernel.py#L20-L98'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L682-L697'
  - 'vllm@62d4bc3c:vllm/compilation/breakable_cudagraph.py#L53-L126'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L105-L149'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: ops-and-kernels
    kind: builds-on
    note: 先分清算子接口和真正执行的 kernel，再看融合换掉了什么
  - to: ascend-config-system
    kind: builds-on
    note: enable_npugraph_ex、static kernel 与 super kernel 三级开关统一由 ascend_compilation_config 配置与门控
  - to: graph-mode-layer
    kind: builds-on
    note: 编译改「算什么」，捕获回放改「怎么提交」，两层的先后在那页
  - to: acl-graph
    kind: builds-on
    note: 普通分段保留编译配置，可断图在运行时切分，回放与捕获预算见该页
  - to: mlp-residual-norm
    kind: builds-on
    note: 融合规则里最常命中的那一对，先理解残差加与归一化的数据依赖
contradicts: []
updated: "2026-12-28"
origin: gap
rawSources:
  - >-
    raw/sha256-47f830dd90bb5d33379d0c67407ff01fee36bfbbcdd6d9c9b0e99f5d7a5bd3a7.md
  - >-
    raw/sha256-9e54d59f6deb57e8785aab24c4142fa6daf432c67a81c0cc2fdba221f5407ea8.md
  - >-
    raw/sha256-ae08a6168aec51b2a7846665a4e0aa2bc0ff900da2edf4d27d8df7939a1a6db0.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

一次残差相加刚写出结果，归一化又要把它读回来。如果两步能在同一个核里完成，中间值就能在片上直接交给下一步。遇到仍要供后续层使用的残差，写回那一份的成本依旧存在。

两个相邻算子如果合并执行，中间结果就可能少写回一次。下面从这个例子看编译器怎么改计算图，以及 `enable_npugraph_ex`、`enable_static_kernel` 和 `enable_super_kernel` 各自在哪一步起作用。

批次补齐见[图模式分层](graph-mode-layer.md)，运行时回放见 [ACL Graph](acl-graph.md)，整卡显存预算见[核心参数调优](core-cli-params.md)。

## 两步计算能不能合着做，再反复用？

默认逐算子即时执行（eager）模型时，哪怕只算一句 `z = x * s + y`，NPU 也要分两趟干活：第一趟把张量 `x` 从全局显存（GM / HBM）读进计算核乘上系数 `s`，把整块中间结果写回显存；第二趟紧接着把这块中间结果从显存整块读回，加上 `y` 再写出。数学运算一次没多，显存带宽与算子下发却白跑了一轮。

**编译图融合（Graph Fusion）在模型启动编译阶段扫描 PyTorch `FX` 计算图（用节点表示算子、用边表示输入输出依赖的程序图），把符合规则的相邻几步整段替换成一个融合算子，从而减少分步任务下发与不必要的中间张量显存往返。** 中间结果能否全程留在 AI Core 片上缓冲（UB），取决于具体融合核实现、片上容量以及后续算子是否还读取该张量。这项改写既可由昇腾本地融合管理器（`GraphFusionPassManager`）按规则完成，也可在允许条件下交由基于 **GE（Graph Engine，昇腾图编译引擎）** 扩展接口的外部编译后端 `npugraph_ex` 执行。

完成图融合后，编译栈还能继续向下叠加两级优化：为常用解码宽度提前编出固定形状算子二进制（**`Static Kernel`**，静态核），并在 ACL 图捕获期把相邻已静态编译的子核二进制进一步合并成大核（**`Super Kernel`**，超核）；再由下游 `ACLGraph` 把定型后的算子序列录下来整串回放。站在昇腾编译栈全景看，这三级递进与门控关系对应下面这张立体拆解图：

```wiki-diagram
file: npugraph-plate-three-tier
```

## 为什么值得合：910B3 真机实证与中间张量访存开销

一个[算子](ops-and-kernels.md)最终由设备上的 kernel 执行。前一个 kernel 算完把结果落回显存，下一个 kernel 再整块读出。**融合省的是这些算子边界的显存搬运与下发开销，不是数学计算量本身。**

这一点在 `Ascend 910B3` 真机微基准（`M = 2048, K = 4096, N = 4096`，数据摘自 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）里看得一清二楚：

- **BF16 基线**：AddRmsNorm 耗 **`63.58 µs`**，紧接 `MatMulV3` 耗 **`256.61 µs`**，两步合计 `320.19 µs`。
- **拆开跑的 W8A8 动态量化链**：把 `MatMulV3` 换成 8 位整数矩阵乘 `QuantBatchMatmulV3`（**`195.61 µs`**），纯矩阵乘本身提速高达 **`1.312×`**。但一旦前序量化以独立算子 DynamicQuant（**`31.79 µs`**）执行，独立量化算子自身的计算与中间张量写出读回开销叠加，瞬间把 `DynamicQuant + QuantBatchMatmulV3` 的合计提速拖低到 **`1.128×`**；连同该组 AddRmsNorm（`65.04 µs`）整段合计 `292.45 µs`（未舍入 `292.446 µs`）只剩 **`1.095×`**——将近一半的量化红利被未融合的独立量化计算与中间读写吃掉了。

注意这组真机微基准测的是**未融合量化链的额外开销本身**，具体模型融合后的端到端收益仍须在目标负载上用设备 Profiler 实测核定。为了看清中间往返到底多搬了多少字节，再拿前面的乘加 `z = x * s + y` 做一个最小维度的教学示意推导（设张量 `4` 行 `8` 列，BF16 每数 `2` 字节）：

```wiki-diagram
file: npugraph-ex
```

上半是不融合走法：中间结果整块落地显存，下个算子再整块读回；下半经融合核 `muls_add`（Triton 实现）只读 `x`、`y` 并直接写最终结果，不单独分配中间张量。按逻辑数据量估算（非设备实测），融合后这 `128 B` 中间往返有机会省掉，`x`、`y` 与最终输出仍须正常读写：

$$\text{中间张量} = 4 \times 8 \times 2\text{ B} = 64\text{ B}, \qquad \text{写出再读回} = 2 \times 64\text{ B} = 128\text{ B}$$

| 访存分项（4 行 × 8 列，BF16 每数 2 B·示意） | 计算式 | 字节数 | 说明 |
| --- | --- | --- | --- |
| 中间张量大小 | $4 \times 8 \times 2\text{ B}$ | **64 B** | 单份中间张量体积 |
| 不融合时的额外一写一读 | $2 \times 64\text{ B}$ | **128 B** | 融合后有机会省掉 |

真正在设备上能省多少，取决于融合核内部怎么排布片上存储与流水，所以**少两个图节点不等于少两次设备下发，也推不出固定加速比**。代价在另一侧：编译期要多付模式识别与产物构建时间，且融合常改变浮点加法与舍入先后次序，上线前必须按容差单独做精度验收。

## 怎么找出能合的一段，又怎么替换

一条融合规则（pass）由三部分组成：要找的计算子图拓扑（pattern）、找到后换上的融合实现（replacement）、以及适用条件。**匹配看的是 FX 图里的算子与依赖边，不是源码里两行写在一起。** 如果中间结果还有别的消费者，替换后的算子必须照样产出它们需要的数据。

以量化模型最常见的「残差加 + 均方根归一化（RMSNorm）接静态量化」为例：替换前两步分别输出残差和与 BF16 归一化结果，量化算子再把 BF16 读回压成 8 位整数（INT8）；替换成单算子 `npu_add_rms_norm_quant` 后，BF16 中间值留在片上直接量化，同时照常返回残差 `[4, 6]` 与整数张量 `[8, 12]`（设输入 `x = [3, 4]`、`residual = [1, 2]`、权重全 1、量化尺度 `s = 0.1`，教学示意）：

```wiki-diagram
file: npugraph-ex-fig-pass-rewrite
```

$$\text{RMS} = \sqrt{\frac{4^2 + 6^2}{2}} = \sqrt{26} \approx 5.10, \qquad q = \text{round}\!\left(\frac{[4, 6] / 5.10}{0.1}\right) = [8, 12]$$

| 阶段（归一化接量化融合前后·示意） | 数值演算 | 融合后是否仍写出到显存 |
| --- | --- | --- |
| ① 残差加 | $[3, 4] + [1, 2] = [4, 6]$ | 是（残差继续往下传） |
| ② 求 RMS | $\sqrt{(4^2 + 6^2) / 2} = \sqrt{26} \approx 5.10$ | 算子内部中间标量 |
| ③ BF16 归一化输出 | $[4, 6] / 5.10 \approx [0.78, 1.18]$ | **否（融合后省去这趟写出再读回）** |
| ④ 静态量化输出 | $\text{round}([0.78, 1.18] / 0.1) = [8, 12]$ | 是（送往下一层整数矩阵乘） |

**开关打开、候选已注册、某一层实际匹配，是三件事。** `GraphFusionPassManager` 读取校验后的配置和硬件能力。前三类有独立融合开关，第四类取决于序列并行。

| 本地规则 | 合并的运算 | 额外条件与硬件门控 |
| --- | --- | --- |
| 归一化接量化（`fuse_norm_quant`） | 残差加 + RMSNorm，紧跟静态或动态量化 | 需 `GRAPH_NORM_QUANT_FUSION`（非 310P）；精度 BF16/FP16；排除指定 **W4A4**（权重与激活均 4 位量化）动态权重；静态候选另需自编译扩展 |
| Q/K 归一化接 RoPE（`fuse_qknorm_rope`） | Q、K 向量各自归一化后紧跟旋转位置编码（RoPE） | 精度 BF16 且发现标准 `Attention` 层；标准模式要求首层头长 `128`；Gemma 式 QKVNormRoPE 放开 `128` 限制，另需 Triton、硬件能力与单 token 进片上缓冲 UB |
| 乘系数接相加（`fuse_muls_add`） | 整块乘一个标量常数，紧跟逐位置相加 | 需 `GRAPH_MULS_ADD_FUSION`（FP16/BF16/FP32 且非 310P）；只登记模型指定的路由缩放常数 `routed_scaling_factor`（缺省 `1.0`） |
| `MatmulReduceScatterFusionPass` | 矩阵乘接 Reduce-Scatter | 启用序列并行且硬件支持 `GRAPH_MM_REDUCE_SCATTER_FUSION` |

归一化里的防除零常数 $\varepsilon$ 只登记了 `1e-5` 与 `1e-6` 两档候选。拿 `v0.34.0` 标准标尺模型对照，就能一眼看清匹配逻辑：

- **`Qwen3-8B` 与 `Qwen3-30B-A3B` 的 Q/K 归一化接 RoPE**：两者均为 BF16、标准上游 `Attention` 层，且 `head_dim = 128`、`rms_norm_eps = 1e-6`，每层先对 Q、K 做逐头 RMSNorm 再加 RoPE，逐项满足第二条规则门槛。
- **W8A8 量化下的残差加 + RMSNorm 接量化**：标准 `Qwen3` 解码层走带 `residual` 的 `Add + RMSNorm`（`eps = 1e-6`），开 A2/A3 动态 W8A8 时紧接量化算子，直接落入第一条规则候选（动态量化按本批输入现算缩放系数，不套用上例固定 `0.1`）。

乘加同样严格校验常数：模型路由缩放为 `2` 时只登记乘 `2` 再加，图里出现乘 `3` 不会顺带命中。**开关只允许编译器尝试匹配，不会擅自篡改模型计算定义。**

## 两条编译路径与四道门控：为什么默认开着却没生效？

每条融合规则在构造时只注册一次，却同时登记到两处：PyTorch 的 pattern matcher（计算图模式匹配器）与外部后端 `npugraph_ex` 的替换接口。**无论最终走本地路径还是外部后端，消费的都是同一批本地规则定义。**

外部后端 `npugraph_ex_compile` 除了消费这批本地规则外，还带有本仓库不可见的闭源图改写（若环境缺少 `npugraph_ex` 包触发 `ImportError`，则自动退回 **TorchAir** `reduce-overhead` 兼容分支）。因此不能把本地四类规则当成优化总数，也不要仅靠缺少本地命中日志就断定外部后端没干活。反过来，**关掉 `enable_npugraph_ex` 也不是关掉融合**，而是切回本地改图通道 `fusion_pass_compile`（经 **AOTAutograd**［PyTorch 提前追踪前向计算图的组件］拿到 FX 图后由 `GraphFusionPassManager` 顺序改写）。

`AscendCompilationConfig` 默认开启外部编译。判断它在当前服务里是否生效，需要核对下面四项。

1. **门控一 · 硬件能力（`A2 / A3 / A5` vs `310P`）**：校验器首先查硬件档案是否具备 `NPUGRAPH_EX` 能力。在支持该能力的 Atlas A2 / A3 / A5 上继续做依赖断言；在不支持的 **Atlas 300I DUO（`310P`）** 上，硬件检查先于依赖断言执行，打印告警后直接把 `enable_npugraph_ex`、`enable_static_kernel` 与 `enable_super_kernel` **三者都设为 `False`**，不抛异常。
2. **配置依赖**。`enable_npugraph_ex` 默认开启，静态核与超核默认关闭。显式传入 `enable_static_kernel` 却省略 `enable_super_kernel` 时，后者跟随前者。校验只要求 `super ≤ static`，没有 `static ≤ npugraph_ex` 断言。只想预编静态核时可以显式关闭超核。
3. **图模式**。普通 `PIECEWISE` 与 `FULL_AND_PIECEWISE` 保留用户的 `ascend_compilation_config`。外部编译器用 `force_eager` 按段处理 FX 图，并按配置执行静态核与超核优化。纯整图清空切点。`NONE` 或不支持的模式关闭三项优化。
   - **Breakable ACLGraph** 在运行时处理断点，平台在 `is_breakable_cudagraph_enabled` 成立时提前返回，跳过 FX 切点设置。`ascend_config.py` 自动关闭 `enable_npugraph_ex`。此时若静态核开启，Worker 用 `capture=True` 初始化，在捕获预热时编核。这条路径要求单段流水线、目标和草稿使用相同 TP ranks，并支持隔离安装。
4. **门控四 · 注意力后端 `FA3` 与上下文并行 `PCP` 联动**：即使你主动切到纯整图，两个特性仍会反向约束你可选的图档位：
   - 训推一致 FA3 在非 eager 下拒绝 `FULL_DECODE_ONLY`，可选择普通分段并保留外部编译。
   - `PCP > 1` 时 `AscendPCPManager` 拒绝纯 `FULL`，还要核对投机方法和模型支持。

四层机制的职责分工如下，融合在前、预编译居中、图捕获在后，彼此协作而互不替代：

| 机制 | 改的是哪一层 | 生效要什么 |
| --- | --- | --- |
| 图融合（本地 Pass / `npugraph_ex`） | 把一段相邻运算换成融合实现 | 规则与 FX 拓扑真正匹配上（外部后端另需过上述门控） |
| `static kernel` | 为选定宽度提前编出固定形状算子二进制 | 显式打开、过硬件/图模式门控、宽度落在筛选范围内且不在黑名单 |
| `super kernel` | 在 ACL 图捕获期把相邻静态子核二进制合成大核 | `static kernel` 已开、未被不兼容算子截断 |
| [ACL Graph](acl-graph.md) 捕获回放 | 复用一整段任务的提交次序与固定地址 | 本轮宽度与批次描述符命中已录档位 |

某一轮未触发图回放，只说明没走录好的快车道，不代表编译期融合失效。下面这张门控图把硬件能力、图模式分流、双路消费与 `static kernel` 宽度筛选收在同一视图：

```wiki-diagram
file: npugraph-ex-fig-three-tier-fusion
```

## static kernel 与 super kernel：固定形状预编译、黑名单与冷启动开销

跨过上述门控后，**`static kernel`（静态核）负责把固定形状的算子二进制编译从运行期挪到启动期；`super kernel`（超核）则在 ACL 图捕获期用 `super_kernel_scope("full_model", ...)` 框住模型前向，录完后调用 `aclgraph.super_kernel_optimize`（配置 `dcci_after_kernel_end: [".*"]`）把相邻已静态编译的子核合成大核并按依赖插入同步。**

### 1. 哪些宽度会被送去静态编译？

分段模式下，`npugraph_ex` 先取 `prefill_cudagraph_capture_token_sizes`，再补入 `decode_cudagraph_capture_request_sizes` 中未出现的值。两者都没设置才退回统一表。

其他模式按解码宽度筛选。独立解码路径还会纳入不超过上限、按查询长度向上对齐的宽度。例如 56 个位置按 6 对齐得到 60，原宽度也保留。下面只看无需额外补档的示意，捕获表 `{2, 4, 8, 16, 32}`、最大并发 $N = 4$、投机草稿数 $k = 1$ 为例（教学示意）：

$$L_{\text{step}} = 1 + 1 = 2, \qquad U_{\text{static}} = 4 \times 2 = 8, \qquad S_{\text{static}} = \{x \in \{2,4,8,16,32\} \mid 2 \le x \le 8\} = \{2, 4, 8\}$$

| 筛选参数（`static kernel` 宽度区间·示意） | 计算式 | 结果 |
| --- | --- | --- |
| 每条请求一步占的位置（下界） | $1 + 1$ | **2** |
| 最大并发对应位置数（上界） | $4 \times 2$ | **8** |
| 送去静态编译的宽度 | 捕获表中满足 $2 \le x \le 8$ 的项 | **`2, 4, 8`** |

当 $k = 3$ 时区间为 `[4, 16]`，保留 `{4, 8, 16}`。筛选看送验步长，与最终接受数无关。

### 2. 冷启动代价、黑名单算子与多机清理边界

开二级和三级加速之前，有四项工程代价必须提前核清：

- **冷启动多出数分钟到数十分钟**：按官方图模式指南，开启 `static kernel` 会在启动图捕获期触发静态编译，视算子数量与模型复杂度**增加数分钟至数十分钟冷启动耗时**（触发时默认可见 Python 告警 `Starting static kernel compilation, the build directory is <path>`；不出现该告警说明未开启或直接命中了静态核缓存）。一旦编译完成，运行期请求处理不再受此影响；但**修改 `enable_super_kernel` 会同步改变静态核编译配置，触发静态核缓存重建**。
- **静态核排除项**。`static_kernel.py` 跳过 `TopKV2`、`GenericBlockSparseAttention`、`QuantBatchMatmulV3`、`TransposeQuantBatchMatMul`、`QuantLightningIndexer` 和 `PoolKeyIndexer`。编译接口还设 `inplace_pass=False`，避免原地改写引起设备回退。
- **多机拓扑整除约束**：多机部署需按节点分组协调编译与产物分发；当未手动设置 `LOCAL_WORLD_SIZE` 且开启外部 DP 负载均衡（`data_parallel_external_lb`）时，初始化逻辑要求完整 DP worker world 且总卡数必须被节点数整除，否则直接抛 `RuntimeError`。
- **进程退出自动卸载**：开启 `npugraph_ex + static_kernel` 后，Worker 会接管 `SIGTERM` / `SIGINT` 信号，退出时通过文件锁异步执行 `$ASCEND_HOME_PATH/opp/static_kernel/ai_core/uninstall.sh` 清理已安装的静态核包。

## 编译过一次，下一次启动能直接用吗？

**编译缓存存的是可重加载的编译产物，不是请求输出或 KV cache。** 冷启动追踪、改写、编译并落盘；后续启动只要缓存键匹配即直接复用——但进程仍须加载权重、划分 KV 缓冲并重新录制 ACL 图，并非瞬间启动。

上游 vLLM 的默认缓存键合并四类哈希因子：环境变量因子、全局配置哈希、追踪到的模型源码哈希与 `AscendCompiler` 编译器哈希（包含 `torch_npu` 版本及 `enable_npugraph_ex`、`enable_static_kernel`、`enable_super_kernel` 三项开关），产物落在 `torch_compile_cache/<hash>/rank_<rank>_<dp_rank>/<prefix>` 目录下。需特别注意两个边界：一是**只要编译出的代码中含 `triton_kernel_wrapper`（如 Triton 融合核），框架会自动跳过磁盘缓存保存**（避免新进程加载时因进程内 `kernel_side_table` 索引失效触发 `AssertionError`）；二是自 `v0.34.0` 起编译器通过 `_without_aot_autograd_cache()` 禁用 PyTorch AOTAutograd 缓存（防 Ascend 图被误存为 Inductor 产物），并将 `VLLM_DISABLE_COMPILE_CACHE=1` 通过 `disable_static_kernel_compile_cache` 传给捕获期静态核编译器（CANN 运行时环境变量与容器层协同见 [昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。

| 看到的记录 | 它能解释什么 | 下一步看哪里 |
| --- | --- | --- |
| 计算图与变换后程序 | 追踪到了哪些操作、图中断与形状约束 | `TORCH_TRACE` 目录 + `tlparse` 解析 HTML |
| 缓存键与加载记录 | 复用旧产物还是触发重编译（含 Triton 跳缓存） | 缓存目录、编译器日志与 `VLLM_DISABLE_COMPILE_CACHE=1` 对照 |
| 静态编译告警与融合日志 | 静态核是否启动编译、本地规则匹配次数 | 查 `Starting static kernel compilation` 与同输入数值验收 |
| 设备运行记录 | 真实核函数耗时与静态/超核覆盖率 | [性能分析](inference-performance-analysis.md)查 `op_statistic.csv`（`static_kernel`）与 `kernel_details.csv`（`super kernel`） |

下图把视觉编译区间、三项独立融合开关和取证入口放在一起。序列并行额外检查矩阵乘与通信融合。

```wiki-diagram
file: npugraph-ex-fig-cache-vision
```

## 视觉编码器也能编译吗？

**视觉编码器编译（`compile_mm_encoder`）改写图片编码程序，视觉图捕获（`cudagraph_mm_encoder`）录下可复用提交次序**（装箱机制见 [视觉图捕获](acl-graph.md#图片先过视觉编码器这一步也能录成图吗)；两者仍对当前媒体执行计算，直接跳过计算的机制见 [多模态视觉编码与特征缓存](multimodal-encoder-cache.md)）。模型须给视觉块接上 `@support_torch_compile` 门控（如 `Qwen2.5-VL` 与 `Qwen3-VL` 的 `VisionBlock`），共享编译配置并用组件类名隔离缓存。

由于视觉编码器输出位置数不受语言主干的 `max_num_batched_tokens` 调度预算限制，上游在视觉编译时将**最后一段编译区间的上界放宽至 $2^{31} - 1 = 2{,}147{,}483{,}647$**（保留前段与末段起点，且不预分配显存）：

$$\text{原区间 } [1, 4],\;[5, 8] \;\longrightarrow\; \text{视觉编译区间 } [1, 4],\;[5, 2^{31} - 1]$$

| 阶段（视觉组件放宽末段区间·示意） | 区间设定 / 输入 | 命中结果 |
| --- | --- | --- |
| 原语言编译区间 | $[1, 4]$、$[5, 8]$ | 上界止于 `8` |
| 放宽后的视觉编译区间 | $[1, 4]$、$[5, 2{,}147{,}483{,}647]$ | 保留 `[1, 4]` 与起点 `5`，仅放宽末段上界 |
| 本次输入 10 个视觉位置 | $10 \in [5, 2{,}147{,}483{,}647]$ | **命中第二个编译区间** |

面对异构多分支模型（如双机 16 卡 `GLM-5.3-Flash` 的 `FULL_DECODE_ONLY` + A2 W8A8 配置），核对图优化须把「静态档位是否覆盖」「融合规则拓扑与门槛是否命中」「运行期是否触发图回放」拆成三次独立检查，该模型的规则盘点与 `4–128` 静态档位实录已归档至 [GLM 昇腾运行时分册](glm-5-3-flash-ascend-runtime.md#持久缓冲刷新aclgraph-分档捕获与-npugraph_ex-图融合)。

## 常见场景的编译融合配置配方（复制即跑）

下面五段命令（配方 A–E）均无续行符行尾注释、复制即可直接运行；线上改配后务必按配方 D 核对生效日志，不要凭参数表面默认值假设优化已开启。

**配方 A：Atlas A2/A3 `v0.34.0` 生产主力（纯整图解码 + 三级编译加速）**

```bash
export TASK_QUEUE_ENABLE=1
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --gpu-memory-utilization 0.85 \
    --max-model-len 16384 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":true,"enable_static_kernel":true}}'
```

- 此例只录整齐解码，便于单独观察解码档位。普通分段同样保留这三项配置。显式开启静态核且省略超核时会同时开启两者。水位 0.85 需按捕获峰值复核。

**配方 B：单变量关闭外部 `npugraph_ex`（切回本地 `fusion_pass_compile` 做故障二分）**

```bash
export TASK_QUEUE_ENABLE=1
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --gpu-memory-utilization 0.85 \
    --max-model-len 16384 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":false}}'
```

- **为什么这样配**：做故障或精度二分时务必遵循单变量递减——若从配方 A 起步（默认已自动跟随打开 `super_kernel`），先依次显式设 `"enable_super_kernel":false` 与 `"enable_static_kernel":false` 剥离三/二级加速；再用配方 B 仅把 `enable_npugraph_ex` 置 `false`，即可在同模型、同图模式下把外部后端与本地 `fusion_pass_compile` 干净隔离开（本地规则默认开启）；若问题仍存在，再按模型实际命中的单条规则逐项排查（如 BF16 `Qwen3-8B` 单独关 `"fuse_qknorm_rope":false`，W8A8 量化模型单独关 `"fuse_norm_quant":false`），不必一上来就用 `--enforce-eager` 把编译和录图一锅端。

**配方 C：Atlas 300I DUO (`310P`) 显式关闭 `npugraph_ex` 限档启动**

```bash
vllm serve /path/to/Qwen3-0.6B \
    --dtype float16 \
    --max-num-seqs 8 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4,8]}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":false}}'
```

- **为什么这样配**：`310P` 硬件档案不含 `NPUGRAPH_EX` 能力，显式设为 `false` 可消除启动期告警刷屏，并配合小档位表控制图捕获显存。

**配方 D：上线后一行核验生效日志（检查后端、静态核与超核是否被静默刷掉）**

```bash
grep -E "enable_npugraph_ex|enable_static_kernel|Starting static kernel compilation|AscendCompiler hash|Skipping npugraph_ex cache|Super kernel optimization" serve.log
```

**配方 E：禁用缓存并抓取 Dynamo 图中断轨迹（单次复现排查）**

```bash
export VLLM_DISABLE_COMPILE_CACHE=1
export TORCH_TRACE=./torch_trace
export VLLM_LOGGING_LEVEL=DEBUG
vllm serve /path/to/Qwen3-8B \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'
```

- **为什么这样配**：先用配方 D 核对 `serve.log` 确认外部后端、静态核编译告警与超核优化有没有被图模式或硬件门控静默清零；需要定位 Dynamo 图中断或排除旧编译缓存干扰时，再用配方 E 单次复现，退出后运行 `tlparse ./torch_trace -o ./tlparse_out --latest` 生成 HTML 报告定位断图节点，排查结束务必切回 `VLLM_LOGGING_LEVEL=INFO`。

## 门控静默清零、冷启动编译与报错排查

按线上排查难度从高到低（**静默失效 → 冷启动与运行期炸雷 → 启动期硬拦截**）收束高频边界：

| 症状与失效阶段 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与处置方式 |
| --- | --- | --- |
| **外部编译未生效** | 可断图关闭外部 FX 编译，普通分段保留配置 | 核对最终模式和各段融合日志，再检查预热期静态核 |
| **静默失效 · `310P` 传了 `enable_static_kernel` 没报错却没加速** | `310P` 缺 `NPUGRAPH_EX` 硬件能力，校验器先于依赖断言打告警并将三项设为 `False` | `310P` 显式置 `enable_npugraph_ex: false` 并限缩捕获档位，不依赖三级融合 |
| **静默联动 · 只传 `enable_static_kernel: true` 却触发超核与缓存重建** | Pydantic `@model_validator(mode="before")` 在省略 `enable_super_kernel` 时自动跟随 `enable_static_kernel`；改超核会令静态核缓存重建 | 需要单独对比静态核时，显式写 `"enable_super_kernel":false` |
| **冷启动炸雷 · 开启 `static kernel` 后服务卡在捕获期十多分钟** | 静态核首次触发会在捕获期按档位编译算子二进制，官方指南明确耗时可达数分钟至数十分钟（日志见 `Starting static kernel compilation`） | 放宽健康检查启动超时、收窄 `cudagraph_capture_sizes`，并保留磁盘缓存避免每次重建；排查缓存问题再临时加 `VLLM_DISABLE_COMPILE_CACHE=1` |
| **运行期/编译炸雷 · 报 `BackendCompilerFailed`、`EZ3002`/`EZ3003` 或 `tiling failed`** | 属于图编译、GE 算子选核或 Host tiling 失败（区别于执行期 `507015` 硬件访存异常）；含 Triton kernel 的图会自动跳过缓存 | 先关 `enable_npugraph_ex` 区分外部后端还是本地融合，再用 `--enforce-eager` 隔离；核对 CANN / OPP 版本并用 `TORCH_TRACE` + `tlparse` 查 Dynamo 图中断 |
| **超核校验失败** | 超核开启而静态核关闭 | 显式关闭超核或开启静态核。仅关闭外部编译不会违反该断言 |
| **启动期硬拦截 · `FA3` 配 `FULL_DECODE_ONLY` 或 `PCP > 1` 配 `FULL`** | 非 eager 下 `FA3` 拒 `FULL_DECODE_ONLY`（抛 `ValueError`）；`PCP > 1` 拒 `FULL`（抛 `NotImplementedError`） | `FA3` 换默认 FIA、`PIECEWISE`（`v0.34.0+` 保留分段 `npugraph_ex`）或 `--enforce-eager`；`PCP > 1` 改用 `FULL_DECODE_ONLY` |
| **启动期硬拦截 · `static kernel` + 外部 DP 负载均衡报 `RuntimeError`** | 未设 `LOCAL_WORLD_SIZE` 且开 `data_parallel_external_lb` 时，要求完整 DP worker world 且总卡数被节点数整除 | 显式设置 `LOCAL_WORLD_SIZE`，或核对完整 DP 拓扑与每节点卡数整除关系 |

## 对照源码

### 源码位置

以下按编译路径分别核对。

- **上游视觉编译、缓存与设计母文（`vllm@62d4bc3c`）**：`compile_mm_encoder` 与 `@support_torch_compile` 见 `compilation.py`、`decorators.py`（来源 1–2），视觉末段放宽至 `2^31 - 1` 见 `piecewise_backend.py` [C3]，四因子编译缓存键、`rank_<rank>_<dp_rank>` 目录与 `VLLM_DISABLE_COMPILE_CACHE` 见 `backends.py` [C4]，`Qwen2.5-VL` / `Qwen3-VL` 视觉门控见来源 5–6，图中断调试（`TORCH_TRACE` / `tlparse`）与融合设计母文见 `debug_vllm_compile.md` [S7]、`fusions.md` [S8] 与 `tlparse` 说明 [S25]。
- 昇腾配置依赖与分段保留见 [C9][C10]。可断图与静态核独立初始化见 [C28][C29][C30][C31]。尺寸筛选与 AOTAutograd 缓存见 [C11]，融合注册见 [C13] 和来源 14–17。FA3、PCP 限制见 [C19][C20]，冷启动与性能分析见 [S24]。
- **真机实测与推导边界**：`Ascend 910B3` 上 BF16 `AddRmsNorm`（`63.58 µs`）+ `MatMulV3`（`256.61 µs`）与未融合 W8A8 `AddRmsNorm`（`65.04 µs`）+ `DynamicQuant`（`31.79 µs`）+ `QuantBatchMatmulV3`（`195.61 µs`）微基准见 910B3 真机基线 [M27]；`128 B` 乘加访存、`[4, 6] → [8, 12]` 归一化量化、`{2, 4, 8}` 静态核筛选与 `[5, 2^31 - 1]` 视觉区间为教学示意设定 [A] 与源码公式推导 [D]；实际模型融合命中次数、外部 `npugraph_ex` 闭源改写与静态/超核实测加速比均须以同负载启动日志与设备 Profiling 核定 [I]。
