---
id: vllm-ascend-repo-map
title: 源码目录地图：把文件放回推理架构
type: concept
summary: 按“想查什么问题”带你认识 vllm 与 vllm-ascend 的两仓目录分工：为什么插件要镜像上游目录结构、读 Qwen3-8B / Qwen3-30B-A3B 应该从哪四个文件起步，以及遇到异构自研模型时如何跨目录定位。
legacyAnchors:
  沿-glm-执行路径读一组文件: 遇到异构自研模型时怎样跨目录定位
  常见误解: 跨仓找文件与目录演进核对
  生产边界与防坑速查表: 跨仓找文件与目录演进核对
aliases:
  - 目录结构
  - 代码结构
  - 仓库结构
  - repo map
  - vllm_ascend 目录
  - vllm-ascend 目录地图
  - 子系统地图
  - csrc 目录
chapters:
  - '07'
order: 10
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/__init__.py#L72-L110'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L247-L285'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L478-L530'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L774-L840'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1283-L1315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1279-L1330'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_runner.py#L135-L180'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L218-L401'
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/__init__.py#L70-L100'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L815-L955'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ec_manager/score_ec_manager.py#L1-L45'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L44'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L589-L635'
  - >-
    raw:sha256-10dbcc4643349133e9f0120ad2262ba67af079e40d1a3f711e124b76e0a52434.md#L1-L579
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: vllm-v1-shape
    kind: builds-on
    note: 先认识 EngineCore、Executor、Worker 与 Runner 的运行时协作，再按职责映射仓库目录
  - to: vllm-ascend-overview
    kind: builds-on
    note: 先认识上游框架和昇腾设备适配的整体边界
  - to: platform-plugin-registration
    kind: builds-on
    note: 入口文件 __init__.py 与 platform.py 的执行时机依赖插件发现与激活机制
  - to: request-call-chain
    kind: builds-on
    note: 用一条请求的实际交接顺序定位对应源文件
  - to: ascend-patch-system
    kind: builds-on
    note: 目录地图把 patch/ 标为运行时替换入口，补丁机制页展开它如何生效
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-10dbcc4643349133e9f0120ad2262ba67af079e40d1a3f711e124b76e0a52434.md
---

刚克隆下 `vllm-ascend` 仓库时，面对 `vllm_ascend/` 底下三十多个子目录和文件，新手最常犯的错就是**按字母顺序从头往下翻**——结果在 `models/` 里啃了几千行特定模型代码，还没搞明白一条普通请求是怎么送进昇腾 NPU 的。源码目录不是按执行顺序排的，而是按“谁管哪块摊子”分的；只有先把文件放回推理架构的对应位置，你才不会在永远不会被调用的分支里打转。

## 先问自己要查什么，再决定打开哪个目录

想象一个运转中的推理工厂，线上只有四个核心工位在接力干活：**EngineCore（引擎核心）**坐在 CPU 上排班与管理块池，决定这一步算哪些请求、借哪些显存块；**Executor（执行器）**充当传令官，把排班表派发给每张 NPU 卡上的 **Worker（单卡工作进程）**；Worker 里的 **Model Runner（模型运行器）**把排班表组装成规整的张量送进网络，最后由模型层调用注意力后端和昇腾算子把矩阵乘完。至于插件注册、配置解析和硬件档案，只在启动开服那一刻决定“今天派哪几位师傅上岗”，线上每步推理并不会重复经过它们。

所以找代码时，**先认清你的问题卡在哪两个工位的交接处**：
- 想查「排班计划是怎么变成模型输入张量和块表的」，直奔 `worker/` 目录里的模型运行器，不要一上来扎进 `models/`——因为等你看到模型前向函数时，输入张量早就拼好了；
- 想查「为什么某条命令开了某个开关却没生效」，先去 `ascend_config.py` 和 `platform.py` 找配置校验与改写；
- 想查「某层归一化或专家路由最后调到哪条昇腾核函数」，从 `utils.py` 的算子登记表顺藤摸瓜到 `ops/`、`attention/` 或仓库根目录的 `csrc/`。

确定起点之后，如果想顺着时间线看清每一步谁调用了谁，可以配合[请求调用链「七站逐站」](request-call-chain.md#七站逐站从哪个函数进往下调谁)一起对照着读；整套框架的组件分工概览见[框架总览](vllm-v1-shape.md)。

## 为什么 `vllm-ascend` 要镜像上游 `vllm` 的目录结构？

很多初学者打开 `vllm-ascend` 时会困惑：为什么上游 `vllm` 里有 `worker/`、`attention/`、`models/`、`core/`，`vllm-ascend` 里又有一套几乎同名的目录？这并不是把上游代码抄了一遍，而是为了**降低跨仓定位的心智负担**——上游保留通用推理骨架，插件在对应同名目录里只放“昇腾 NPU 需要接管或扩展的那一块”。

具体来看，上游 `vllm`（`v0.30.0` 配套提交 `ced6857a`）牢牢掌握着三个与芯片无关的控制底座：`v1/engine/` 负责引擎主循环，`v1/core/` 负责请求排班与 KV 缓存（键值缓存）块池管理，`v1/executor/` 负责把每步任务发给多卡进程。沿着普通同步的 `EngineCore.step()` 往里看，能一眼摸清两仓是如何接力的：调度器排好本轮计划后，`EngineCore` 先非阻塞地把 `execute_model` 扔给执行器，趁着卡上开始干活的空档在 CPU 上准备结构化输出所需的语法允许位掩码（`grammar_bitmask`），接着再阻塞等待前向结果返回（开启异步批次队列 `step_with_batch_queue()` 时，相邻两圈的提交与回收会错峰重叠，详见 [EngineCore](vllm-engine-core.md#批次队列下一圈的调度和这一圈的计算叠起来)）。这里有个极易误判的细节：**非阻塞的只是“发出指令”那一瞬间，后面拿结果依然要等设备算完。**

正因为目录名刻意镜像，读代码时一定要提防“同名不同责”的陷阱——最典型的是 **`vllm_ascend/core/` 绝不是完整的 `EngineCore` 或主调度器**。它里面只装着昇腾侧的调度器扩展插件（比如重算调度、短请求优先、动态负载调度等）及缓存构建辅助，真正驱动整台引擎运转的主循环与主块池仍然在上游 `vllm/v1/engine/` 与 `vllm/v1/core/`。拿不准某个同名目录干什么时，看类的继承关系和是谁导入了它，比猜目录名靠谱得多。

## 按职责找文件：`vllm_ascend/` 五层子系统地图

把 `vllm_ascend/`（`v0.30.0` 基线下直接树项共 `36` 项，含 `24` 个子目录；`v0.32.0rc` 增至 `37` 项并移入 `worker/v1/` 回退；`v0.34.0` 与 `main` 扩至 `38` 项并物理移除 `worker/v1/` 与顶层 `eplb/`）与仓库根目录的 `csrc/` 按职责摊平，正好对应上游底座加上插件五层：

| 层级 | 核心目录 / 文件 | 职责边界 |
| --- | --- | --- |
| **上游 `vllm/` 控制底座** | `v1/engine/`、`v1/core/`、`v1/executor/` | 引擎主循环、请求排班与显存块池、多卡工作进程分发（与插件 `core/` 不同） |
| **① 启动与硬件档案** | `__init__.py`、`platform.py`、`ascend_config.py`、`device/hardware_profile.py`、`patch/`、`_310p/` | 插件发现、配置严检、芯片能力表、运行时补丁与 310P 兼容分支 |
| **② 卡上执行中枢** | `worker/worker.py`、`worker/model_runner_v1.py`、`worker/v2/`、`core/`、`spec_decode/`、`sample/` | 单卡拼输入、块表更新、图回放、投机草拟与采样（`v0.34.0+` 仅留二代 `worker/v2/`） |
| **③ 定制模型与算子** | `models/`、`quantization/`、`ops/`、`attention/`、`model_loader/`、`eplb/` | 架构注册覆写、量化方案、昇腾算子与注意力后端（顶层 `eplb/` 于 `v0.34.0` 清理） |
| **④ 通信、编译与观测** | `distributed/`、`compilation/`、`xlite/`、`device_allocator/`、`ec_manager/`、`observability/` | 多卡通信域、ACL Graph / `npugraph_ex`、显存分配器、视觉特征缓存与运行期守卫 |
| **⑤ 根目录 `csrc/` 底座** | `csrc/`（主机编排、核内实现、PyTorch 绑定与 Meta 形状推导） | C++ 与 AscendC 自编译核函数，编译后暴露至 `torch.ops._C_ascend` |

遇到具体问题时，直接拿下面这张“问题 → 目录”速查表挑入口（以 `v0.30.0` 为基准，跨版本目录迁徙一并收进文末「对照源码 · [版本差异](#版本差异)」）：

| 你此刻想查的问题 | 先打开哪个路径 | 它是从哪里接进系统的 |
|---|---|---|
| 插件怎么被 vLLM 发现、配置怎么校验改写 | `__init__.py`、`platform.py`、`ascend_config.py`、`config_utils.py` | 安装包声明的插件入口点与启动期配置校验 |
| 怎么区分 Atlas A2/A3、950（A5）与 310P 的硬件能力 | `device/hardware_profile.py`、`_310p/`、`device_allocator/` | 不可变硬件能力档案与显存分配器选择 |
| 哪些上游函数在内存里被动态换掉了 | `patch/`（下分 `platform/` 与 `worker/`） | 平台导入与单卡工作进程初始化时按条件加载 |
| 排班计划怎么拼成输入张量、块表与图回放 | `worker/worker.py`、`worker/model_runner_v1.py`、`worker/v2/` | 上游执行器调用 `NPUWorker`；`v0.30.0` 默认一代运行器，`v0.32.0rc` 起默认二代并在 `v0.34.0` 彻底移除一代 |
| 投机解码草拟与最终采样选词在哪跑 | `spec_decode/`、`sample/` | `v0.30.0` 位于顶层目录；后续演进中逐步收拢进 `worker/v2/` |
| 特定模型结构、权重加载与量化精度怎么接 | `models/`、`model_loader/`、`quantization/`、`eplb/` | 架构注册表、权重加载器与量化方案注册表（顶层 `eplb/` 专家负载均衡于 `v0.34.0` 随一代运行器一并清理，相关状态保留在 `worker/v2/eplb.py`） |
| 每一层注意力、归一化和专家路由怎么算 | `attention/`、`ops/` | 平台选定的注意力后端与树外算子（`CustomOp`）拦截表 |
| 多卡通信、整图捕获与运行期观测怎么接 | `distributed/`、`compilation/`、轻量推理加速后端 `xlite/`、`ec_manager/`、`observability/` | 多卡通信组初始化、图编译包装、多模态特征缓存与运行期监控钩子 |
| 为什么有个算子在 Python 里找不到实现 | 仓库根目录 `csrc/` | C++ 与昇腾核函数（AscendC）源码，编译后暴露给 `torch.ops._C_ascend` |

注意：判断一个模块重不重要，看它在请求链路上接手了什么数据、改写了什么状态，而非看目录文件多少；且**同一个目录里经常同时躺着多份互斥的实现**（例如 `attention/` 里既有标准注意力也有稀疏或线性注意力后端，`worker/` 里在 `v0.30.0` 同时放着一代和二代两套运行器）。找到目录只是拿到了楼层号，具体进了哪间房，还得跟着当前部署配置往下追。

## 跟着 `Qwen3-8B` 与 `Qwen3-30B-A3B` 走一趟标准主线

如果你是第一次完整通读 `vllm-ascend`，最省心的练手对象是结构干净的 **`Qwen3-8B`（标准稠密分组查询注意力 GQA 模型）** 和 **`Qwen3-30B-A3B`（标准混合专家 MoE 模型：每层 128 个可路由专家，每个词元选中 8 个计算）**。按下面四步顺序打开文件，半小时就能把主干串起来：

1. **第一站 · 启动认卡与选工位**：先看 `vllm_ascend/__init__.py` 确认插件向 vLLM 交出了什么，再打开 `platform.py` 与 `device/hardware_profile.py`，看平台怎样查表识别当前昇腾芯片能力、初始化 `ascend_config.py`，并把单卡执行类指定为 `NPUWorker`。
2. **第二站 · 单卡接活与拼输入**：打开 `worker/worker.py` 看它怎么接住上游派发下来的调度计划 `SchedulerOutput`，再跳进模型运行器（`v0.30.0` 默认看 `worker/model_runner_v1.py`，开启 V2 或升级到新版则看 `worker/v2/model_runner.py`），看懂排班表怎样变成输入词元编号 `input_ids`、位置索引 `positions` 和物理块表（记录逻辑块映射到哪块显存的表）。
3. **第三站 · 模型前向与三处算子落点**：这里最容易让新手绕晕，记住口诀“**骨架留上游，算子换昇腾**”——
   - `Qwen3-8B` 和 `Qwen3-30B-A3B` 的网络结构直接复用上游 `vllm/model_executor/models/` 里的 `qwen3.py` 与 `qwen3_moe.py`，**你在 `vllm_ascend/models/` 里根本找不到它们**；
   - 真正跑起来时，标准配置下 `platform.py` 会把注意力层导向 `attention/attention_v1.py`（`AscendAttentionBackend`），而均方根归一化、旋转位置编码等基础层经 `utils.py` 的可覆写算子拦截表自动切进 `ops/layernorm.py` 与 `ops/rotary_embedding.py`；
   - 遇到 `Qwen3-30B-A3B` 的混合专家层，路由选专家、跨卡分发与汇聚则全部落进 `ops/fused_moe/`（核心文件是 `moe_comm_method.py`、`token_dispatcher.py` 与 `moe_mlp.py`）。
4. **第四站 · 编译融合与整图回放**：最后顺手看一眼 `compilation/compiler_interface.py`、`compilation/passes/`（例如满足头维度 128 等条件时把归一化与旋转编码融成一步的 `qknorm_rope_fusion_pass.py`）和 `compilation/acl_graph.py`，就知道为什么线上推理不是逐条把小算子零散喂给 NPU 了。

## 遇到异构自研模型时怎样跨目录定位

当你要排查的不是标准 `Qwen3`，而是上游仓库里压根没有、或者带着私有混合注意力与特殊残差结构的自研模型（例如双机 16 卡的异构模型 `GLM-5.3-Flash`）时，阅读顺序要倒过来：**先在 `Worker / Runner` 核实调用方和返回值约定，再去 `vllm_ascend/models/` 追模型私有层和算子绑定**。

之所以先看调用方，是因为多机流水线并行（PP）和异步调度下，运行器返回给上游的东西并不总是“已经算好的新词元”——它可能是普通结果、需要等 `get_output()` 就绪的异步对象、`None`，或者是传给下一段流水线的中间张量。在 `v0.30.0` 的 `worker/worker.py` 里，非末段流水线工作进程把中间张量异步发往下一段后，两代运行器的收尾约定就有细微差别：**二代运行器直接返回 `None`**，而**一代运行器还要检查是否存在 KV 传输连接器输出**（没有连接器信息才返回 `None`，有的话会返回一个携带完成记录的空结果对象）。回到上游普通同步的 `EngineCore.step()`，只有 `execute_model` 返回 `None` 时才会接着补发第二次 `sample_tokens` 采样调用。

核准调用契约后，再进 `vllm_ascend/models/__init__.py` 查架构名被注册到了哪里。以 `GLM-5.3-Flash` 为例，`v0.30.0` 起已按模块拆进 `models/glm5next/` 子目录（其超连接残差、线性注意力、稀疏注意力与多步投机草拟怎样在历史双机算例里串联执行，已完整收拢在 [GLM-5.3-Flash 昇腾平台接线与运行器实录](glm-5-3-flash-ascend-runtime.md)）。另外，排查多卡通信建链或昇腾软件栈（CANN）下发流水时，请结合 `distributed/`、`utils.py` 以及[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)；读 `platform.py` 里的 `check_and_update_config` 配置更新函数时，别忘了先看函数开头的两道早退守卫——一旦发现设备不是 NPU 或还没拿到 `model_config`，后面的配置改写压根不会执行。

## 跨仓找文件与目录演进核对

| 读码 / 排查踩坑现象 | 真实根因与边界条件（`v0.30.0` 主基线） | 正确定位路径 |
|---|---|---|
| **在 `vllm_ascend/models/` 里搜不到 `Qwen3` 或 `Llama`** | 标准模型直接复用上游 `vllm/model_executor/models/`，插件只通过 `CustomOp` 替换底层算子 | 上游看网络结构，插件看 `attention/`、`ops/` 与 `utils.py` 算子表 |
| **改了 `vllm_ascend/worker/model_runner_v1.py` 升级后找不到文件** | `v0.30.0` 默认走 `model_runner_v1.py`；`v0.32.0rc` 移入 `worker/v1/` 回退并默认二代运行器；`v0.34.0` 与 `main` 已物理删除 `worker/v1/` 与顶层 `eplb/` | 先确认本地分支/镜像版本，新版统一看 `worker/v2/model_runner.py` |
| **以为 `vllm_ascend/core/` 就是引擎主调度循环** | 引擎主循环与默认块池在上游 `vllm/v1/engine/` 与 `vllm/v1/core/`，插件 `core/` 仅含扩展调度器与缓存构建辅助 | 同开双仓，先看 `vllm/v1/engine/core.py` 再追插件扩展 |
| **看到 `EngineCore.step()` 非阻塞提交，误以为整步推理异步不等待** | 只有发出 `execute_model` 调用时非阻塞（顺手算语法掩码），紧接着仍会阻塞等待本步结果 | 区分普通同步 `step()` 与异步重叠的 `step_with_batch_queue()` |
| **对着 `platform.py` 读了半天改写逻辑，却发现启动时没生效** | `check_and_update_config` 顶部有非 NPU 设备与 `model_config is None` 两道早退守卫 | 先确认调用时机已传入有效 `model_config` 且平台已激活为 NPU |

需要核对不同版本目录变迁对启动参数或配置文件的升级冲击时，可直接打开 [推理工作台](#/tools) 快速检查。

## 对照源码

### 怎么开与阅读起点

目录地图本身没有运行开关；排查线上问题时，先用[一条请求的代码路径](request-call-chain.md#七站逐站从哪个函数进往下调谁)确认停在哪一站，再按上文五层地图打开对应文件。若需核实本地镜像与社区提交是否一致，务必核对安装包实际 git commit（本页仅依据固定源码快照核验，不代表任意现场镜像未被二次修改）[!]。

### 源码位置

以下全部锚定在 `v0.30.0` 主基线（`vllm-ascend@c09d3e20` + `vllm@ced6857a`），按阅读顺序分为三组（四版本完整目录与运行器演进矩阵见本节上方「版本差异」）：

- **启动注册、硬件档案与平台早退**：插件注册入口 `register()` 与 `register_model()` 见 `vllm_ascend/__init__.py`[C1]；硬件能力档案 `HardwareProfile` 见 `vllm_ascend/device/hardware_profile.py`[C8]；平台注意力后端选路与 `check_and_update_config` 顶部两道早退守卫见 `vllm_ascend/platform.py`[C2][C3]；`v0.30.0` 通过环境变量切二代运行器的补丁入口见 `vllm_ascend/patch/platform/patch_use_v2_model_runner.py`[C12]。
- **上游主循环与单卡执行中枢**：上游 `EngineCore.step()` 非阻塞提交、准备 `grammar_bitmask`、阻塞取结果以及 `step_with_batch_queue()` 见 `vllm/v1/engine/core.py`[C13]；单卡进程 `NPUWorker.execute_model()` 及流水线非末段一代/二代运行器返回分流见 `vllm_ascend/worker/worker.py`[C4]，多卡通信初始化见同文件 `_init_worker_distributed_environment`[C5]；一代运行器输入准备见 `vllm_ascend/worker/model_runner_v1.py`[C6]，二代运行器主类见 `vllm_ascend/worker/v2/model_runner.py`[C7]；多模态视觉特征缓存管理见 `vllm_ascend/ec_manager/score_ec_manager.py`[C11]。
- **模型注册与算子拦截**：昇腾定制与覆写模型架构登记（含 `models/glm5next/`）见 `vllm_ascend/models/__init__.py`[C9]；树外算子（`CustomOp`）登记表与注册循环见 `vllm_ascend/utils.py`[C10]；两仓架构对照参考快照见[S14]。
- **口径说明**：`v0.30.0` 下 `vllm_ascend/` 直接树项 `36` 项（含 `24` 个子目录）为对提交 `c09d3e20` 目录树实点[D]；正文“五层子系统地图”与“四步入门走读”均为便于初学者的阅读划分[A]，实际调用路径仍以当前部署配置分支为准[I]。下一页可继续阅读[怎样读 vllm-ascend 源码](reading-vllm-ascend.md)。
