---
id: npu-platform
title: NPUPlatform：配置校验与设备实现选择
type: feature
legacyAnchors:
  落到-glm-双机这一层交出的名字和数: 不同芯片与特殊模型怎么走分叉
  混合状态怎样改变块长与注意力选择: 不同芯片与特殊模型怎么走分叉
  常见误解: 启动参数拦截与静默改写核对
  生产边界与防坑速查表: 启动参数拦截与静默改写核对
summary: >-
  NPUPlatform 是昇腾插件提供给 vLLM 的平台实现。它在启动时检查参数、补齐默认值，并根据硬件能力选择执行器、注意力后端和编译器。
aliases:
  - NPUPlatform
  - platform.py
  - 平台类
  - 昇腾平台类
  - PlatformEnum.OOT
  - check_and_update_config
  - get_device_total_memory
  - get_attn_backend_cls
  - worker_cls
  - 默认 token 预算
  - 回退档
  - refresh_block_size
chapters:
  - '07'
order: 60
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L89-L289'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L307-L363'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L478-L543'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1036-L1113'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1020-L1354'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1355-L1827'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L218-L383'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1482-L1554'
  - 'vllm@ced6857a:vllm/engine/arg_utils.py#L2701-L2987'
  - 'vllm@ced6857a:vllm/config/vllm.py#L1590-L1845'
  - >-
    raw:sha256-1dc31584af8351da9ceeef16c9e41373f5abd84c2501b7f0f7b4f67dd4866b6d.md#L1-L1290
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: vllm-platform-interface
    kind: builds-on
    note: 先理解平台契约：上游提了哪些固定问题、当前平台怎么选出来
  - to: platform-plugin-registration
    kind: builds-on
    note: NPUPlatform 类路径由平台插件入口点返回后才按需导入实例化
  - to: hardware-devices
    kind: builds-on
    note: NPUPlatform 按 A2 / A3 / Ascend 950（A5）与 310P 硬件画像分流能力与执行器
  - to: cann-hccl
    kind: builds-on
    note: 平台对外交出 NPUCommunicator 类并协调设备通信器选择，底层集合通信见 HCCL 页
  - to: kv-cache-spec
    kind: builds-on
    note: 平台在此把普通模型缓存块长对齐为 128 并豁免混合模型，五种块大小消歧见缓存规格页
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-1dc31584af8351da9ceeef16c9e41373f5abd84c2501b7f0f7b4f67dd4866b6d.md
  - >-
    raw/sha256-deeaac288e4901b0b767fc1a62fe08407cceb4040cf308ba9e3e8654a4244bce.md
---

启动 `vllm serve` 后，日志里的缓存块大小可能从 16 变成 128。常规在线服务没有指定单步预算时，平台从 2,048 个词元起算。默认图捕获上限还要看解码宽度，最高为 512。是谁决定了这些值？沿着外部硬件插件入口 `PlatformEnum.OOT` 就能找到 `NPUPlatform`。

在上一页 [Platform 契约](vllm-platform-interface.md) 中，我们看到上游 vLLM 准备了一张固定问卷；本页顺着 `v0.30.0` 主基线，拆开昇腾这边交出的完整答卷——它究竟在何时拦下错误配置、动了哪些参数、又替引擎选出了哪些昇腾组件。

## 你写在命令里的配置，为什么不是最后生效的那一份

想象你在昇腾服务器上准备拉起一个标准模型——比如 `Qwen3-8B`（36 层稠密模型）或 `Qwen3-30B-A3B`（48 层混合专家模型，MoE）。上游 vLLM 本身是按英伟达 GPU 习惯写出来的：它默认每块键值缓存（KV cache）只装 `16` 个词元（token），默认尝试用 PyTorch 原生的 CUDA 编译器，默认也不知道昇腾 `A2 / A3 / 310P / Ascend 950（A5）` 四代芯片各自支持哪些算子。

如果昇腾平台只当一张“只读硬件说明书”，启动很快就会撞墙：要么拿着 GPU 参数一路跑到加载完几十 GiB 权重后才在算子里炸掉，要么要求每个运维手动背下十几条昇腾专属参数。因此，从参数解析开始，昇腾就通过三道接管动作把主动权握在手里：

```wiki-diagram
file: platform-surface-qwen3
```

沿着上图自上而下，启动标准 `Qwen3` 模型时 `NPUPlatform` 会依次干三件事：

1. **解析前先铺路，再对照硬件档案做体检**：在命令行解析阶段，平台钩子 `pre_register_and_update` 先装好全局[补丁](ascend-patch-system.md)，把 `--quantization ascend` 和昇腾扩展的 `--kv-cache-dtype` 塞进合法候选名单，让解析器认得它们；随后在构造汇总配置时，对照当前芯片的硬件能力档案（`HardwareProfile`，统一登记 `A2`、`A3`、`Ascend 950 / A5` 与推理卡 `310P` 的能力边界），在建通信组、加载权重之前就把不兼容的组合当场拦下。
2. **在同一入口里就地补齐昇腾默认值**：用户没手写单卡执行器（Worker）类名时，按芯片档案自动指派标准 `NPUWorker`（`v0.30.0` 默认搭载第一代运行器 MRV1，显式设 `VLLM_USE_V2_MODEL_RUNNER=1` 才切第二代 [Model Runner V2](model-runner-v2.md)）；开启[前缀缓存](prefix-caching.md)或[分块预填充](chunked-prefill.md)时，把普通非混合模型的缓存块长（`block_size`）改写为 `128`；用户未指定静态图捕获档位时，把默认捕获上限收口为单步解码最大宽度且封顶 `512`（去掉上游面向 CUDA 的翻倍冗余），并挂载昇腾自己的编译器与静态执行图（ACLGraph）包装类。
3. **卡上建层时统一答复算子后端**：Worker 拉起模型逐层初始化时，向平台询问“这一层该用哪套注意力算子”。标准**分组查询注意力（GQA）**——无论是 `Qwen3-8B` 全 36 层还是 `Qwen3-30B-A3B` 全 48 层——都会统一查表拿到 `AscendAttentionBackend`，不需要为每一层另写私有绕行逻辑。

## 为什么这层非要能改配置，代价在哪

**让平台能“就地改写”配置，是为了把昇腾硬件的硬约束消化在启动最早期，让普通用户用最简命令就能把模型拉起来。**

最直观的例子就是 `--block-size`。你不传它时，上游缓存配置对象（`CacheConfig`）会先填进 `16`；但昇腾分页注意力算子在开启前缀缓存（复用公共提示词的 KV 块）或分块预填充（把长提示词拆成多步计算）时，按 `128` 个词元对齐才能发挥片上访存效率。`NPUPlatform` 在启动体检阶段顺手把 `16` 改写成 `128`，你才不用每次启动都手敲 `--block-size 128`。反过来，如果换上自带线性状态层的混合模型，更早一步运行的模型补丁已经算好了多组缓存对齐所需的专用块长，平台识别到混合标记（`is_hybrid`）就会**特意绕开“改回 128”这一步**，把算好的块长原样保住。

把修改权交给平台固然省心，但也带来三项必须在排障时记牢的隐性约束：

1. **命令行里写的值，不等于卡上真正跑的值。** 排查“我明明配了怎么没生效”时，不能只盯命令行和[昇腾配置体系](ascend-config-system.md#解析完还会被改写生效值不是你写的值)，还得先确认 `NPUPlatform` 有没有在启动期把参数静默重置过。
2. **拦截规则与默认代际会随版本演进。** 同样的并行参数，在 `v0.30.0` 默认一代运行器下会被当场拒绝；到了 `v0.32.0rc` 不仅默认切到二代运行器、还在选注意力后端时新增 KV 缓存精度强校验；至 `v0.34.0` 与 `main` 更是彻底删掉了一代运行器，不再保留老路径回退。
3. **“故意拒答”本身会悄悄改写默认预算。** 平台在设备运行库初始化之前会主动拒绝回答“这张卡总共有多少显存”，结果直接让上游参数解析器按 `0` 字节核算，把未显式配置预算的在线服务拉回小档起点 `2048`。

## 校验与改写怎样影响执行

当上游 `VllmConfig` 把命令行参数和默认值汇总成一份完整配置单后，会在构造收尾时调用 `NPUPlatform.check_and_update_config`。在 `v0.30.0` 主基线里，这趟启动体检与改写按六段自上而下推进——注意**校验和改写是在同一个入口里穿插进行的**，后段报错会直接终止进程，前段已经改写的值自然随之作废：

```wiki-diagram
file: platform-check-order
```

逐段看每一关到底防什么翻车、改了什么开关：

1. **第一段 · 建日志与两道早退**：先配置昇腾日志输出；如果当前目标设备不是 `npu`，或者缺少模型配置（`model_config`），平台直接礼貌退出，绝不干扰纯 CPU 工具或残缺配置。
2. **第二段 · 七项前置组合体检（任一不合即当场中止）**：在浪费几十秒建分布式通信组、读权重文件之前，先把昇腾不支持的并行与特性组合一网打尽——涵盖模型运行器代际（如 Ascend 950 上跑 DeepSeek V4.1 强制要求 MRV2）、稀疏索引器流水线并行（Indexer PP）、路由回放、预填充/解码上下文并行（PCP / DCP）、投机解码草稿模型 DCP、全局并行组合（含 KV 缓存流水线并行 KVPP 与稀疏融合注意力 SFA 副本索引器）以及 [Engram 条件记忆](engram-conditional-memory.md)。其中最容易踩坑的三条并行红线如下：

| 体检关卡 | 什么时候会触发，怎样才算合格（`v0.30.0` 主基线） | 不合格的后果 |
|---|---|---|
| **预填充上下文并行（PCP）与运行器** | 默认一代运行器（MRV1）下只要 `PCP > 1` 直接拦截，即便数据并行 `DP = 1` 也不放行；切到二代运行器（MRV2）后才允许 `PCP > 1` 及 `DP > 1` 同开；标准分组查询注意力（GQA）或多查询注意力（MQA）同时开启 PCP 与 DCP 时，还要求 `PCP == DCP` | 直接抛 `ValueError` |
| **独立草稿模型的解码上下文并行（DCP）** | 开启[投机解码](speculative-decoding.md)且 `DCP > 1` 时，先禁止动态候选词数；若存在独立草稿模型且草稿**非多头潜在注意力（MLA）**：`PCP > 1` 走通用相等校验，`PCP = 1` 则要求草稿张量并行 `TP > KV 头数`、$\text{DCP} \le \lfloor \text{草稿 TP} / \text{KV 头数} \rfloor$，且每组 KV 头对应的查询头（Q 头）数能被 `DCP` 整除（MLA 草稿直接放行） | 直接抛 `ValueError` |
| **KVPP 与稀疏融合注意力（SFA）副本索引器** | `KVPP > 1` 交给专属校验器核对；非独立草稿且启用 SFA 副本索引器时，要求 $\text{DCP} \in \{\text{PCP},\; \text{TP} \times \text{PCP}\}$ | 抛校验错误或 `AssertionError` |

3. **第三段 · 识别量化与守住 8 位浮点（FP8）门禁**：自动识别模型目录下的量化方法并校验极低比特向量量化（TurboQuant）；紧接着把住一道硬门槛——只要你把 KV 缓存或索引器 KV 精度设为 `fp8`，平台立刻核查当前芯片档案是否支持 `FP8_ATTENTION`。只有具备原生 FP8 注意力能力的 **Ascend 950（A5）** 能过关，在 `A2 / A3 / 310P` 上当场报错，绝不让你启动到一半再爆算子不支持。
4. **第四段 · 清理 GPU 专属开关、建立昇腾配置并核对分离角色**：先校验[专家负载均衡（EPLB）](eplb.md)，再把一批只在 NVIDIA GPU 或 AMD ROCm 上才存在的开关打告警并重置回安全值——包括级联注意力、CPU KV 空间字节数、KV 缩放重算、多模态编码器后端、英伟达性能标记（NVIDIA NVTX）追踪、ROCm 分段预填充以及投机草稿单独指定量化（昇腾草稿统一继承主模型量化）。（注意这些早期 `platform.py` 钩子运行在完整 `AscendConfig` 构造与 Worker 补丁激活之前，只能基于上游 `VllmConfig` 与硬件档案决策。）清完场后构造进程单例 [AscendConfig](ascend-config-system.md)，校验 DeepSeek V4 张量并行与细粒度 TP 所需的抢占卸载连接器，再核对 [PD 分离（预填充与解码分离）](pd-disaggregation.md) 角色红线：

| 开关或调度策略 | 允许部署的节点角色与前提 | 违反后的实际行为 |
|---|---|---|
| **均衡调度（`enable_balance_scheduling`）** | 仅允许 PD 混部（`kv_both`）或未配 KV 传输的单体服务 | 显式设为预填充（`kv_producer`）或解码（`kv_consumer`）节点时直接报错 |
| **重算调度（`recompute_scheduler_enable`）** | 仅允许在解码节点（`kv_consumer`）开启 | 在预填充节点（`kv_producer`）会打告警并**静默重置为关**；非 PD 节点直接报错 |
| **KV 载入失败重算策略（`recompute`）** | 仅支持普通注意力模型，不支持混合状态模型 | 混合模型直接触发断言失败 |
| **解码动态负载均衡（DyntraLB）** | 仅限单机多 DP 的解码节点（`kv_consumer`、`DP > 1`、`nnodes_within_dp == 1`），且与均衡调度互斥 | 违反任一条直接抛 `ValueError` |

5. **第五段 · 敲定编译后端与静态执行图档位**：先把昇腾轻量整图引擎 Xlite、`--enforce-eager`（强制即时执行）、不支持的编译档位以及编解码器模型的图模式收敛干净；随后把昇腾自己的编译器类 `AscendCompiler` 挂进配置，并**固定把 PyTorch 默认的 `use_inductor` 设为 `False`**（详见[图模式层](graph-mode-layer.md)）。这一步最容易引起误会：关掉的是 PyTorch 面向 GPU 的默认 Inductor 编译路，**绝不等于关掉了昇腾图模式**。具体按三种图档位分流：
   - **纯即时模式（`cudagraph_mode == NONE`）**：同步关闭编译、扩展图优化 `enable_npugraph_ex`、静态内核与超内核；
   - **分段捕获（`PIECEWISE`）**：除显式开启可打断图开关（`VLLM_USE_BREAKABLE_CUDAGRAPH`）外，要求编译档位为 `VLLM_COMPILE`，写入算子切分点，并关闭上述三项整图扩展；
   - **整图捕获（`FULL`）**：清空切分算子列表，并按张量并行（TP）对齐图捕获尺寸（当开启序列并行 SP、共享专家数据并行或稀疏上下文并行时）；其余不支持的档位统一回退到 `NONE`。
6. **第六段 · 指派执行器、刷新块长与配置显存分配器**：当 `worker_cls` 为 `"auto"` 时，按硬件能力档案挑出对应 Worker，再调用 `refresh_block_size` 按固定优先级敲定最终 `block_size`（独立草稿共享主模型配置先跳过 → 仍为 `None` 时兜底 `128` → A5 的 8 位微缩放缓存格式 `C8_MXFP` 须为 `512` 整数倍否则改写 `512` → `deepseek_v4` 限定 `{32, 64, 128}` → **混合模型 `is_hybrid` 直接豁免跳过** → 普通模型开前缀缓存或分块预填充时统一改为 `128` → Xlite 将大于 `128` 的块长压回 `128`，五种块大小辨析见[缓存规格](kv-cache-spec.md)）。最后在标准硬件档案上自动开启全部自定义算子（`custom_ops = ["all"]`），按需切换昇腾扩展调度器，完成 SFA / DCP / KV / SP 一致性复核并调整底层 NPU 内存分配器环境变量。

想把自己的 `vllm serve` 命令提前过一遍体检、看清哪些开关会被平台改写或冲突拦截，可以直接把命令带入[推理工作台](#/tools)核对，并对照[昇腾附加配置体系](ascend-config-system.md)。


## 默认预算为何不能只看一个数字

很多初次在昇腾上拉起 `vllm serve` 的人都会遇到一件怪事：自己明明用的是 `64 GiB` 显存的大卡，没写 `--max-num-batched-tokens`（每步最多塞进模型计算的词元总数，即单步调度预算），启动日志里打出来的默认预算却只有 `2048`，长提示词全被拆成了好几步。

把上面 `check_and_update_config` 的六段改写，和更早一步发生在参数解析阶段（`EngineArgs`）的“拒答总显存 → 回落默认预算 `2048`”放在同一张时间线里，两条启动链条的前后因果就一目了然：

```wiki-diagram
file: npu-platform-fig-override-cascade
```

先划清第一道边界：这里算的不是显存容量，而是**调度预算**——调度器每一步最多允许凑多少个词元一起进前向计算（调度侧用法见[调度器](vllm-scheduler.md)）。当你没显式传这个参数时，上游按“先问显存 → 按容量挑档 → 四步加减”三段来拍板：

1. **第一段 · 平台被问总显存，故意先不答。** 在汇总配置对象之前，上游参数解析器会先向平台打听“这张卡总共有多少显存”，打算大卡给大预算、小卡给小预算。但在 `v0.30.0` 主基线下，`NPUPlatform.get_device_total_memory` 采用**守卫式查询**：只要底层的 `torch.npu` 运行库还没初始化，它就主动抛 `NotImplementedError` 拒答；只有等 Worker 真正完成设备初始化后，它才调用 `torch.npu.mem_get_info` 给出真实总显存。之所以这么谨慎，是因为在主进程过早唤醒设备运行库，会让后续多进程正式拉卡时直接报错。上游捕获这个异常后并没有停机，而是默默吞掉、把显存暂时按 `0` 字节往下算。
2. **第二段 · 按容量三档挑起点，另设批式数据并行 MoE 特例支路。** 上游 `get_batch_defaults` 按显存容量与调用入口（`UsageContext`）分成三档（无调用上下文时退回兜底常量：token 预算 `2048`、最大并发请求数 `128`）：

| 硬件显存容量档位（`v0.30.0` 上游） | 在线 API 服务（词元预算 / 并发请求数） | 离线库调用（词元预算 / 并发请求数） | 昇腾早期启动去向 |
|---|---|---|---|
| `>= 160 GiB`（如 B200 / B300） | `16384` / `1024` | `16384` / `1024` | 不命中 |
| `>= 70 GiB` 且设备名不含 `a100` | `8192` / `1024` | `16384` / `1024` | 不命中 |
| **其余小档**（含查询异常归 `0` 字节） | **`2048` / `256`** | `8192` / `256` | 参数解析早于 `torch.npu` 初始化，常规在线服务落此档 |

挑完容量档位之后，上游紧接着还会检查一次是否命中**批式数据并行 MoE（`use_batched_dp_moe`）**——也就是在多数据并行（`DP > 1`）并开启专家并行，且专家分发后端选了低时延高吞吐专家通信库 DeepEP 或高速点对点传输专家并行（NIXL EP）的场景。一旦命中，上游只会把**未显式传入的词元预算起点**单独改成 `256`，而未显式传入的请求数上限依然沿用上表起点（`256` 恰好也是上游 MoE 层默认最大词元数，绝不能据此反推通信算子内核最多只能收 `256` 个词元）。更多 CLI 跨层联动与序列并行取整细节见[核心 CLI 参数与跨层联动](core-cli-params.md#为什么昇腾在线服务默认批预算是-2048拆解-6-分支求值与-sppcp-静默取整)，默认预算的完整推导统一保留在本页。

3. **第三段 · 两道独立闸门与四步后处理。** 无论你在命令行里有没有写参数，前面问显存和挑档位都会照常跑一遍；真正决定写不写回去的，是**词元预算**与**并发请求数上限**各自独立的一道闸门——你显式传了哪一项，就只锁住那一项原值，**不会阻止另一项省略的参数继续被翻倍或收窄**。对于省略的字段，上游依次做四道加减：
   - **吞吐模式翻倍**：若开启 `--performance-mode throughput`，省略的词元预算和省略的请求数上限分别翻倍；
   - **关分块预填充时抬升**：若关闭了分块预填充，省略的词元预算至少抬到单请求最大长度（`max_model_len`），否则连一条满长提示词都塞不进一步；
   - **多模态前缀模型下限抬升**：若是多模态前缀语言模型（`is_mm_prefix_lm`）且单个媒体项需要有效词元预算，就把省略的单步预算抬高到能完整装下单个媒体项（跨轮视觉特征复用另归 [多模态视觉编码与特征缓存](multimodal-encoder-cache.md) 管理）；
   - **双向收窄封顶**：先把省略的词元预算压在 `并发请求数上限 × 单请求最大长度` 之内，再反过来把省略的请求数上限压在最终词元预算之内。

把这条链条串起来，三个最容易混淆的概念就能彻底拆开：
- **启动早期拒答显存，不等于卡上没显存。** 真正的可用显存是在 Worker 拉起卡、加载完权重之后，通过前向试跑扣减算出来的（详见[显存探测与容量核算](kv-cache-memory-profiling.md)）。
- **落入 `2048` 档，不等于“昇腾默认每步只能算 2048 个词元”。** `2048` 只是在线 API 服务落入小档后的起点，后面还会经过四步加减；只要你在命令行显式传了 `--max-num-batched-tokens 8192`，常规场景下你的数字就会穿过闸门 A 原样生效——唯一例外是同时开启序列并行（SP）与预填充上下文并行（`PCP > 1`）时，`ascend_config.py` 会将显式值向上取整到 `TP × PCP` 的整数倍（例如 `TP=4, PCP=2` 下 `8193` 会被圆整为 `8200`）。
- **调度预算，不等于缓存块大小。** 前者管“这一步模型一次吞多少词元”，后者管“KV 缓存在显存里按多大一页切块管理”（五种块大小辨析见[缓存规格](kv-cache-spec.md)）。


## 不同芯片与特殊模型怎么走分叉

标准 `Qwen3` 跑在 `Atlas A2 / A3` 上走的是最顺滑的主干道；一旦换了芯片型号，或者模型里混进了线性注意力、稀疏索引器等特殊层，`NPUPlatform` 就会在**硬件档案、注意力后端、特殊层豁免**三个岔路口切出不同分支。

先看最直观的硬件分流——`v0.30.0` 把四代昇腾芯片的能力收口进统一的硬件能力档案（`HardwareProfile`），平台不再在代码里到处写零散的 `if/elif` 猜型号，而是查档案统一派发：

| 芯片硬件档案（`v0.30.0`） | 自动指派的单卡执行器（`worker_cls="auto"`） | 注意力后端族与量化配置族 | 8 位浮点注意力（`FP8_ATTENTION`）门控 |
|---|---|---|---|
| **Atlas A2 / A3** | 标准 `NPUWorker`（支持标准补丁且开启 Xlite 时切 `XliteWorker`） | 标准后端表；加载标准昇腾量化配置类 | 拦截（硬件不支持原生 FP8 注意力） |
| **Ascend 950（A5）** | 标准 `NPUWorker` | 标准后端表；支持 `FP8_OPTIMIZED` 适配器 | 放行（原生支持 FP8 缓存与索引器 KV） |
| **Atlas 310P** | 专用 `NPUWorker310` | 兼容后端表（`AscendAttentionBackend310`）；加载 310P 专用量化类 | 拦截 |

再看建层时的注意力后端选路。标准模型逐层初始化时都会向 `NPUPlatform.get_attn_backend_cls` 问名字，平台按三元组**（是否多头潜在注意力 MLA、是否稀疏、是否压缩）**查表作答：
- 普通模型如 `Qwen3-8B` / `Qwen3-30B-A3B` 对应 `(False, False, False)`，全层拿走 `AscendAttentionBackend`；
- 标准多头潜在注意力（MLA）拿 `AscendMLABackend`，稀疏融合注意力（SFA）拿 `AscendSFABackend`，压缩注意力（DSA）拿 `AscendDSABackend`；
- **第三代融合注意力（FA3）是一条高门槛特例支路**：在 `v0.30.0` 主基线下，只有当**未开启 PCP** 且同时打开强化学习训推一致性开关（`rl_config.enabled` 与 `rl_config.enable_training_consistency`）时，平台才会尝试切入 `AscendFABackend`，并立刻拒绝 MLA / 稀疏组合、核对 `flash_attn_npu_v3.flash_attn_with_kvcache` 接口是否就绪（开启该模式可能带来吞吐回落）；否则退回常规昇腾插件后端。

如果你部署的是同时混排多种注意力结构的**混合状态模型**（例如同时含稀疏注意力与线性状态层），还要留意两处平台特例：
1. **块长两次护航**：在 `check_and_update_config` 的 `refresh_block_size` 中，平台见到 `is_hybrid` 标记就会主动跳过“普通模型改回 `128`”的规则，保住前期混合模型补丁算出的专用块长；等 Worker 真正载完模型进入 `update_block_size_for_backend` 时，如果同时满足关闭前缀缓存、启用混合 KV 管理器、配了 KV 传输且处于对齐模式（`mamba_cache_mode == "align"`），平台还会对线性状态块做二次对齐。
2. **特殊层可绕开平台通用表**：某些稀疏索引器层或线性注意力层会直接在算子层内部绑定专用后端，不再依赖平台通用查表结果（完整后端谱系见[注意力后端家族](attention-backend-family.md)）。历史双机 `GLM-5.3-Flash`（`db701c1f`）触发的 `640` 块长豁免、`index_topk` 精度覆写、层内私有后端与旧版 `DP + PCP` 拦截全过程，已归档至 [GLM-5.3-Flash 分册六](glm-5-3-flash-ascend-runtime.md#冷启动插件接线关键-patch-与三项显存扣减)。

沿着平台交出的三份结果，启动链路顺势流向下一站：单卡执行器类名送入 [Worker 启动与生命周期](npu-worker-lifecycle.md)，最终块长与缓存精度送入[状态池与块分配](vllm-kv-block-allocation.md)，注意力后端类名落进逐层前向执行。**切记：平台体检通过只代表配置组合拿到入场券，不代表权重格式、自编译算子和芯片显存一定全部跑通。**

## 启动参数拦截与静默改写核对

启动期遇到参数拒收、预算缩水或静默改写，先按下表定位原因；改配前可把命令带入[推理工作台](#/tools)做四版本预检，多卡集群启动报错可对照[推理排障总纲](inference-troubleshooting.md)锁定首错节点：

| 常见现象或报错特征 | 真实根因与版本边界（`v0.30.0` 主基线） | 排查顺序与建议动作 |
|---|---|---|
| **在线服务默认单步预算跌到 `2048`** | `EngineArgs` 解析默认参数早于 `torch.npu` 初始化，`get_device_total_memory` 守卫拒答，上游按 `0` 字节落入在线小档起点 `2048` | 生产环境显式传入 `--max-num-batched-tokens`（常规场景穿透闸门保留原值；开 SP + `PCP > 1` 时会向上圆整到 `TP × PCP` 倍数） |
| **`PCP (Prefill Context Parallelism) is not supported`** | `v0.30.0` 默认一代运行器（MRV1）下只要 `PCP > 1` 即直接拒绝（即使 `DP = 1` 也不放行） | 显式设置 `VLLM_USE_V2_MODEL_RUNNER=1` 切到二代运行器，或升级 `v0.32.0rc+` 默认 MRV2 |
| **`Invalid draft model parallel config for speculative decoding`** | 独立非 MLA 草稿模型在 `DCP > 1` 且 `PCP = 1` 时，未满足草稿 `TP > KV 头数`、$\text{DCP} \le \lfloor \text{草稿 TP} / \text{KV 头数} \rfloor$ 或每 KV 头对应的 Q 头数能被 `DCP` 整除 | 核对草稿模型头数与并行切分（MLA 草稿直接放行，动态候选数先于此被拒） |
| **开启 `--kv-cache-dtype fp8` 启动即报错** | 平台核对硬件档案的 `FP8_ATTENTION` 能力，仅 **Ascend 950（A5）** 放行；`v0.32.0rc+` 还会按后端 `supported_kv_cache_dtypes` 强校验 | 在 `A2 / A3 / 310P` 上使用芯片支持的缓存精度，勿直接套用 A5 的 FP8 配置 |
| **`enable_balance_scheduling` / `recompute_scheduler_enable` 报错或被静默关闭** | 均衡调度只许 `kv_both` 或非 PD 单体；重算调度只许 `kv_consumer`（在 `kv_producer` 上会告警并静默关掉）；混合模型禁 `recompute` 失败策略 | 核对 `kv_transfer_config.kv_role` 与调度策略是否匹配，勿在预填充节点强开重算调度 |
| **`ACL graph is incompatible with ASCEND_LAUNCH_BLOCKING=1`** | 开启了同步调试环境变量，却未同时关闭静态执行图（ACLGraph） | 调试定位算子报错时同步加 `--enforce-eager`，正式压测务必清掉 `ASCEND_LAUNCH_BLOCKING` |
| **误以为 `use_inductor=False` 导致图模式失效** | 平台固定关掉 PyTorch 默认 GPU 编译器 Inductor，另挂 `AscendCompiler` 与 `ACLGraphWrapper` | 查看日志里实际的 `cudagraph_mode` 与 `compilation_config.mode`，不要拿 `use_inductor` 判断 |

## 对照源码

### 怎么开与关键接线

- **无需手动开启**：安装 `vllm-ascend` 后由[平台插件注册](platform-plugin-registration.md)惰性激活 `NPUPlatform`（`_enum = PlatformEnum.OOT`、`device_name = device_type = "npu"`、`ray_device_key = "NPU"`、`device_control_env_var = "ASCEND_RT_VISIBLE_DEVICES"`、`dispatch_key = "PrivateUse1"`、`simple_compile_backend = "eager"`）[C1]。
- **解析前铺路与默认图上限**：`pre_register_and_update` 先调 `adapt_patch(is_global_patch=True)` 装全局补丁，再把 `ascend` 注入 `--quantization`、把昇腾扩展精度注入 `--kv-cache-dtype`，并按硬件档案导入标准量化类或 310P 专用量化类；`apply_config_platform_defaults` 负责写入收口后的默认图捕获上限（封顶 `512`）[C2]。
- **汇总配置调用时序**：上游 `VllmConfig.__post_init__` 先跑 `try_verify_and_update_config`（混合模型配置补丁在此先算出专用块长），再调 `current_platform.check_and_update_config(self)` [C10]；而默认调度预算在此之前由 `EngineArgs` 内的 `get_batch_defaults` 与 `_set_default_max_num_seqs_and_batched_tokens_args` 定好 [C9]。

### 源码位置速查

| 看什么 | 去哪里（`v0.30.0` 基线 `vllm-ascend@c09d3e20` / `vllm@ced6857a`） |
|---|---|
| 身份字段、总显存守卫查询、通用注意力查表、编译器/图包装/通信器类名 | `vllm_ascend/platform.py`：`NPUPlatform`、`get_device_total_memory`、`get_attn_backend_cls`、`get_compile_backend`（`AscendCompiler`）、`get_static_graph_wrapper_cls`（`ACLGraphWrapper`）、`get_device_communicator_cls`（`NPUCommunicator`） |
| `check_and_update_config` 六段主干与两道早退 | `vllm_ascend/platform.py`：`check_and_update_config` [C3] |
| 七项前置校验（运行器、PCP/DCP、独立草稿 DCP、KVPP/SFA 等） | `vllm_ascend/platform.py`：`_validate_model_runner_config`、`_validate_pcp_dcp`、`_validate_draft_decode_context_parallel_config` 等 [C4] |
| GPU 专属开关清理、PD 角色校验与编译/图模式三档收口 | `vllm_ascend/platform.py`：`_fix_incompatible_config`、`_check_ascend_config`、`_update_compilation_modes`、`_setup_compile_backend` [C5] |
| 执行器指派、FA3 训推一致性门控、图上限计算与分配器环境 | `vllm_ascend/platform.py`：`_setup_worker_and_scheduler`、`_validate_fa3_backend`、`_get_reduced_cg_cap`、`_validate_sfa_dcp_kv_sp`、`_set_pytorch_npu_alloc_env` [C6] |
| 四代芯片硬件能力档案（A2 / A3 / Ascend 950 / 310P） | `vllm_ascend/device/hardware_profile.py`：`HardwareProfile`、`default_worker_cls`、`FP8_ATTENTION` [C7] |
| 缓存块长优先级与 `is_hybrid` 豁免 | `vllm_ascend/utils.py`：`refresh_block_size` [C8] |
| 早期显存异常归零、三档预算与批式 DP `256` 四步后处理 | `vllm/engine/arg_utils.py`：`get_batch_defaults`、`_set_default_max_num_seqs_and_batched_tokens_args` |

### 推导口径与核验边界

- **静态推导与版本边界**：未显式传入 `--max-num-batched-tokens` 时在线 API 服务落入 `2048` 起点再经四道后处理的结论，系依据 `EngineArgs` 调用顺序早于 `torch.npu` 初始化与 `get_device_total_memory` 守卫抛错做的源码静态推导 [D]；同理，常规非混合模型 `block_size` 从 `16` 改写为 `128`、混合模型凭 `is_hybrid` 豁免，以及 `use_inductor = False` 不等同于关闭 ACLGraph 的结论，均基于固定基线条件路径推导 [D]。
- **基准设定与历史归档对照**：正文以 `Qwen3-8B` / `Qwen3-30B-A3B` 在常规 `A2 / A3` 路径作为主线教学基准 [A]；历史固定镜像 `db701c1f` 的旧版四项前置校验顺序、无条件总显存拒答与 `index_topk` 精度覆写见离线源码摘录快照 [S11]，完整双机 GLM 案例已归档至 [GLM-5.3-Flash 分册六](glm-5-3-flash-ascend-runtime.md#冷启动插件接线关键-patch-与三项显存扣减)。
- **待核实项**：本页不含平台钩子的真实启动耗时测量（且配置对象在多进程场景下可能被多次构造），也不替代现场容器的最终生效配置快照与 NPU 实机启动日志 [I]。
