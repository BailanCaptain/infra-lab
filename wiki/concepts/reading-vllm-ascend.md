---
id: reading-vllm-ascend
title: 怎样读 vllm-ascend 源码：先抓请求主线，再带着问题追到实现
type: concept
legacyAnchors:
  放到-glm-双机沿-r1-读一遍先碰到什么: 遇到异构模型与跨机请求时怎样定位代码
  怎样沿跨机请求定位两个仓库的实际执行代码: 遇到异构模型与跨机请求时怎样定位代码
  常见误解: 双仓读码与跨版排查核对
  生产边界与防坑速查表: 双仓读码与跨版排查核对
summary: >-
  vllm-ascend 是挂在 vLLM 上的昇腾硬件插件，一条推理请求跑的是两个仓库拼装起来的代码。本页用白话讲清为什么不能按目录硬啃、怎样先抓稳七站请求主线，再沿数据流、配置流、实现流三条路线追查源码，并给出异步报错定界与跨版本行为比对的实操方法。
aliases:
  - 源码阅读方法
  - 怎么读源码
  - 定位方法
  - 查代码
  - 版本对照
  - 读源码
  - 从报错找代码
  - 按符号对照
  - 三条追查路线
  - 问题驱动读源码
  - vllm-ascend 源码阅读
chapters:
  - '07'
order: 20
sources:
  - 'vllm-ascend@4fdaeb39:setup.py#L506-L518'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/__init__.py#L72-L118'
  - 'vllm@62d4bc3c:vllm/v1/executor/abstract.py#L54-L103'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L309-L591'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L974-L1269'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L787-L871'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1300-L1340'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L805-L887'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1386-L1478'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L944-L1034'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/__init__.py#L15-L115'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/acl_graph.py#L291-L308'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/layernorm.py#L88-L106'
  - >-
    raw:sha256-a319a8e811d379832d7afc360f3115c6143c7cb0961012943e875d4c5e0da129.md#L1-L622
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/eplb.py#L1-L60'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/__init__.py#L18-L80'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L620-L662'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: vllm-ascend-overview
    kind: builds-on
    note: 先知道插件从哪几处接进 vLLM，才能判断读到的文件会不会被执行
  - to: request-call-chain
    kind: builds-on
    note: 先沿请求调用链认清七站的进程、通道与函数入口，再按本页三条路线带着问题下钻源码
  - to: vllm-ascend-repo-map
    kind: builds-on
    note: 用职责地图确定起始文件，再按本页方法顺着调用与数据流下钻
  - to: ascend-patch-system
    kind: builds-on
    note: 理解运行时补丁与条件导入如何改变最终执行的实现
  - to: ascend-config-system
    kind: builds-on
    note: 源码阅读中的配置追踪路线，以配置系统的合并、校验与平台改写链为基础
contradicts: []
updated: '2026-12-29'
origin: gap
rawSources:
  - >-
    raw/sha256-a319a8e811d379832d7afc360f3115c6143c7cb0961012943e875d4c5e0da129.md
  - >-
    raw/sha256-e0f950d1ccf5d480b9a409090ad90dbf226c8fc6eb3a14c60b462a609e4dfe4e.md
---

追一次推理请求时，在一个仓库里找到调用点，却找不到实际运行的函数。另一个常见现象是改了函数、重启了服务，日志里仍然看不到自己的改动。要找到真正的执行路径，先从启动时选中的平台查起。

## 动手读码前先认清边界：一条请求怎样横跨两个仓库

可以把推理服务想象成一家分工明确的餐厅：上游 `vLLM` 负责前厅接待（网络接口收包、把文字切成词元）、排号分桌（调度器按显存块预算排班）以及往后厨递菜单（执行器向每张卡派发任务）；而 `vllm-ascend` 就是后厨里专门操作昇腾 NPU 灶台的厨师班子，负责把菜单变成卡上的张量计算、注意力读写和图回放。

在 `v0.34.0` 标准主基线（`vllm@62d4bc3c` + `vllm-ascend@4fdaeb39`）下，以最常见的 `Qwen3-8B` 请求为例，两仓的真实交接边界一目了然：

```wiki-diagram
file: ascend-vs-upstream-qwen3
```

图里虚线画的是**冷启动接管**：安装 `vllm-ascend` 时，它会在包元信息里向 Python 登记几张“名片”（即 `entry_points`，告诉宿主程序“需要昇腾插件时去哪里找我”）。vLLM 进程启动时按名片自动唤醒 `NPUPlatform` 平台类，由它根据硬件能力档案决定默认块长、注意力后端和单卡工作进程，同时登记一批可覆写算子（`CustomOp`，上游预留的算子替换基类）并按条件装入运行时补丁（`patch`，在内存里把个别上游函数换成昇腾版，完整激活链见[插件发现与模型注册](platform-plugin-registration.md#发现过滤激活)）。

图里实线画的是**线上每一步真实跑过的路**：上游的调度器与执行器（`Executor`）把本步排班计划发下来后，立刻由昇腾单卡工作进程 `NPUWorker` 与模型运行器 `NPUModelRunner` 接手，拼好输入词元和物理块表（记录逻辑块映射到哪块显存的表），驱动昇腾注意力后端与算子算出隐藏状态，再采样交回新词元。值得注意的是，像 `Qwen3-8B` 这类标准模型，**网络骨架代码本身直接复用上游 `vLLM`**，只是每层里调用的归一化和注意力被无缝换成了昇腾实现。

顺着请求流向清点，`vllm-ascend` 一共通过六个口子接进上游流程：平台接口配置、单卡工作进程、定制模型注册、注意力后端、`CustomOp` 算子拦截表和运行时补丁（逐站代码入口见[一条请求的代码路径](request-call-chain.md#vllm-ascend-从六个口子接进-vllm)）。正因两边互相穿插，读代码时千万不要只开一个仓库，更不要单凭文件在哪个目录就断定它会不会被执行。

## 为什么先抓请求主线，而不是按目录从头翻

上一页的[源码目录地图](vllm-ascend-repo-map.md)已经把两仓目录按“谁管哪块摊子”铺平了。但目录是按职责归档的，不是按代码执行的时间先后排的——如果你顺着文件树从上往下读，很容易在 310P 兼容分支、没开启的卸载特性或冷门模型文件里耗掉半天，合上编辑器依然说不清一条请求怎么变成输出文字。

真正高效的读法是**先沿一条普通请求跑通七站主线**：请求入口 → 排班调度 → 准备输入 → 逐层前向 → 采样与草拟 → 状态更新 → 流式返回。前两站和最后两站主要在上游 `vLLM` 的前端与调度器里，中间三站集中在 `vllm-ascend` 的模型运行器、注意力与算子目录（每一站对应哪个进程、从哪个函数进入，直接对照[一条请求的代码路径](request-call-chain.md#七站逐站从哪个函数进往下调谁)）。

把主线骨架立住之后，再看任何新特性都有了坐标系：碰到一个陌生开关、算子或补丁，只需追问“它插在第几站、改了哪份输入或输出”。至于[PD 分离](pd-disaggregation.md)（把首字预填充和逐字解码拆给两组机器分别跑）、投机解码或其他未开启的开关，等主线通顺后再带着具体问题去对应目录补读即可。

## 带着问题下钻：五步走读流水线与三条追查路线

面对几十万行代码，“我想看看模型是怎么推理的”这种宽泛问题根本读不出结论。开读之前，先把困惑改写成一个**能核对输入和输出的小问题**，例如：“四行输入拼进同一批，为什么最后只采样两行？”“我传了 `enable_flashcomm1: true`，为什么日志里还是没生效？”“代码里写着调用 `RMSNorm`（均方根层归一化），跑起来究竟进了哪份昇腾核函数？”

每一个具体问题都能归进下面三条追查路线，并合入一张从入口锁版本到设备同步点的五步走读流水线：

```wiki-diagram
file: reading-vllm-ascend-fig-5step-trail
```

- **路线一（数据流）**：问数据是怎么一步步变形的——盯着张量形状、所在设备（CPU 还是 NPU）和数据类型往前追；
- **路线二（配置流）**：问开关为什么没按预期生效——从输入参数一路追到合并、校验改写和真正读取它的消费者；
- **路线三（实现流）**：问这一行调用到底跑了哪份代码——顺着模型调用点查注册表、类继承和补丁导入条件。

不管走哪条路线，读完每个函数都强迫自己答出四件事：**输入是什么、输出是什么、改了什么持久状态、在什么条件下才会走进来**。下面我们逐条演练。

## 路线一：沿请求数据往前追，盯紧形状、设备与类型

很多初学者追数据流时，容易一头扎进最底层的算子实现，结果绕了五层调用彻底忘了自己从哪来。好用的办法是**只在组件交界处记录输入输出**：以[输入准备页](prepare-inputs-flow.md#ac-第三轮如何拼接)里 A、C 两条请求合批的一步为例，每跨过一道交接门，就在笔记里填一行“进来什么、出去什么、留在谁手里”：

| 交接边界 | 交进来的数据 | 产出的结果或状态变化 | 负责组件 |
|---|---|---|---|
| 调度计划 → 输入准备 | 请求进度、本步安排词元数、显存块编号 | 拼齐的词元张量、位置索引、物理块表与采样行下标 | 模型运行器 |
| 输入准备 → 模型前向 | 词元或嵌入向量、位置索引、块表与注意力元数据 | 隐藏状态向量与更新后的 KV 缓存（键值缓存） | 模型层与注意力后端 |
| 隐藏状态 → 采样选词 | 被选中参与采样的行、词表预测分数、采样参数 | 本步新生成的词元编号或草拟词元 | 采样与执行侧 |

**沿数据流追到采样时，记下张量所在设备和精度。** 例如要求模型输出合法 JSON 时，MRV2 的 `sample` 会在有语法约束且分数非空时，调用 `structured_outputs_worker.apply_grammar_bitmask`，在设备上原地屏蔽不合法的候选词。先核对请求编号和掩码对应的行，再追下一个采样操作。专家负载均衡的跨步状态另看 `worker/v2/eplb.py`。

## 路线二：沿配置流追查，为什么你传了开关却没生效

排查“我明明把开关设成 `true` 了，怎么一点效果都没有”时，最忌讳搜到命令行解析那一行就收工。在 `vllm-ascend` 里，一个配置从用户敲进命令到真正改变算子行为，要过**四道关口：多路输入合并 → 强类型派生校验 → 平台角色二次改写 → 下游消费者条件判断**。

以昇腾序列并行通信开关 `FlashComm1`（把长序列的激活张量沿序列维度切分以省显存并配合通信重叠，配置键为 `enable_flashcomm1`）为例，在 `v0.34.0` 下顺着配置流走一遍：

1. **先看两路输入怎样合并**：`ascend_config.py` 的派生校验函数 `derive_and_validate` 会同时读取 `--additional-config` JSON 里的 `enable_flashcomm1` 与环境变量 `VLLM_ASCEND_ENABLE_FLASHCOMM1`，二者取**逻辑或**（任何一路为真即视为用户显式开启）。
2. **区分“关着就改写后端”和“开着但不满足条件只告警”**：如果最终 `effective_flashcomm` 为假，代码会把 `parallel_config.all2all_backend` 改写为 `"flashinfer_all2allv"` 以关闭混合专家（MoE）序列并行；如果为真，代码接着检查当前部署是不是支持序列并行的并行拓扑与模型族（带专家并行的 MoE 模型，或张量并行 `TP > 1` 且流水线并行 `PP == 1` 的稠密 `Qwen3.5` 家族）——条件不满足时，它只打印一条 `Disabling.` 告警，**这个分支并不会反手改写 `all2all_backend`**。 当 MoE 序列并行已经用 All-Gather 与 Reduce-Scatter 替代归约时，框架会关闭互斥的 `quantized_all_reduce_config.enable`。
3. **再查平台角色是否二次改写或直接拦停**：就算解析阶段全通过，平台钩子 `NPUPlatform` 仍可能按部署角色推翻你的设置。比如重算调度开关 `recompute_scheduler_enable` 写在 PD 分离的预填充（`kv_producer`）节点上时会被告警强行关回，写在非 PD（混部/未配 KV 传输）节点上则直接抛错拒启；均衡调度 `enable_balance_scheduling` 只要遇到非混合模式（`kv_role` 不是 `kv_both`）的 KV 传输配置，同样启动即报错（完整配置覆盖链见[Ascend 配置系统](ascend-config-system.md#解析完还会被改写生效值不是你写的值)）。
4. **最后追到真正消费它的算子**：字段被读出来，不代表就改变了计算路径——有些消费者在函数开头发现硬件或维度不达标，会直接走早退分支。

## 路线三：沿实现流定位，这一行调用到底跑了谁的代码

读模型代码时最容易产生错觉：“我在上游 `qwen3.py` 里清清楚楚看到它调了 `RMSNorm`，怎么会跑到昇腾的代码里去？”这是因为 `vllm-ascend` 在构造对象和模块导入时藏了多层“换人机制”：

- **标准模型的算子拦截**：像 `Qwen3-8B` / `Qwen3-30B-A3B` 的解码层代码留在上游，字面调用的是 `RMSNorm`。但 `RMSNorm` 继承自上游预留的 `CustomOp` 可覆写基类——启动时 `vllm_ascend/utils.py` 会把 `RMSNorm` 登记进拦截表 `REGISTERED_ASCEND_OPS`，映射到 `AscendRMSNorm`；运行期一旦实例化，就会自动走进昇腾子类并落到底层核函数（逐级下钻见[从算子到 AI Core](op-to-ai-core.md)）。
- **定制模型的层内直绑**：遇到上游没有的自研模型时，模型类直接由 `vllm_ascend/models/` 自注册，里面既可能走 `CustomOp` 拦截表，也可能在某一层里直接绑定专用注意力后端，压根不查平台通用映射表。
- **按条件导入的补丁**要看入口文件。平台按 `HardwareProfile` 选 Mamba 实现，Worker 在 `HAS_TRITON` 成立时先导入 `patch_ascend_ops`、再导入 `patch_triton`。定位实际绑定见[Patch 机制](ascend-patch-system.md#排查时怎样确认跑的是哪一份代码)。

## 遇到异常先划清证据边界：报错的那一行，往往不是闯祸的那一行

线上崩掉贴出一长串 Python 调用栈（`traceback`）时，新手常直接盯着最底下落在 `vllm-ascend` 里的那一帧死磕。这里有两道极易踩空的“视野陷阱”：

第一道陷阱是**多进程日志交错**。推理服务里同时跑着前端、引擎核心和多张卡的工作进程；一旦某张卡先崩溃，其余进程紧跟着报连接断开或集合通信超时。排查时必须先往前翻，按[出问题时判断它停在哪一站](request-call-chain.md#出问题时判断它停在哪一站)认清日志前缀，抓住**最早抛出的那条原始异常**，不要把后面一排连带退出的受害者当成元凶。

第二道陷阱是**昇腾任务的异步下发机制**。CPU 把算子指令丢进 NPU 任务队列就立刻继续往下跑，并不原地等算子算完；如果前面某个算子在卡上算错了，错误并不会当场在那个算子的 Python 代码行炸出来，而是**憋到下一次流同步点（`synchronize()`）才浮出水面**。例如 `ACLGraph`（昇腾整图捕获回放机制）的包装器 `ACLGraphWrapper.__call__` 在回放前就有一处条件式同步——只有同时满足以下三项，它才会在回放前等待主流把之前提交的任务全部跑完：
1. 当前处于 `FULL` 整图模式；
2. 当前不是合并整图的 `EAGLE`（特征级投机草拟方法）草稿模型路径；
3. 且未开启 `enable_enpu`（开启时由模型运行器自行编排更新与回放顺序）。

因此，**调用栈停在整图回放的 `synchronize()` 这一帧，只说明错误在这里暴露了，不代表错出在图回放本身**；反过来，哪怕调用栈里一帧 `vllm-ascend` 都没出现，也完全可能是昇腾配置或前面异步提交的设备核函数埋的雷。只读静态源码能帮你理清断言条件与候选嫌疑，但**没有真机日志或最小复现步骤之前，永远只把静态推断写成“候选原因”，不要直接断言为已证实根因**。

## 跨版本对照源码：比的是行为与分支，绝不是行号

当你升级版本，或者排查“为什么 `v0.34.0` 跑着好好的，换个分支表现变了”时，千万不要扫一眼两个提交的同一文件“都在 80 多行，长得差不多”就放过。正确的跨版本比对分三步：**先固定两个完整提交号 → 按类名与函数名对齐同一份职责 → 喂入同一组输入逐行比对条件分支与状态变化**。

以 `AscendRMSNorm.forward_oot` 为例。把发布版和主线固定到同一组含残差的输入，先看两个提交如何判断 `enable_custom_op()`，再对比开启与关闭时分别调用了什么。

```wiki-diagram
file: ref-diff
```

输入 `x = [1, 2]`、残差 `[1, -1]` 时，相加得到 `[2, 1]`。两版在同一处分流。

- 开关为真时，调用 `npu_add_rms_norm_bias`，融合处理残差、归一化与偏置。
- 开关为假时，调用 `torch_npu.npu_add_rms_norm`，若存在偏置再补加。A5 具备 `RUNTIME_CUSTOM_OPS` 能力，批不变模式仍可能让它走这条路径。

比较两个提交，先用 `git show <提交号>:<路径>` 读快照，再用 `git diff <提交A> <提交B> -- <路径>` 看增删。文件改名时按类名或函数名用 `git grep` 重新定位。这次两版的分支一致。若实际结果不同，下一步就查设备能力、批不变开关与算子包。

## 遇到异构模型与跨机请求时怎样定位代码

前面我们用标准 `Qwen3-8B` 建立起了两仓读码直觉。如果你面对的是跨机专家并行（EP）或包含私有混合注意力层的异构模型，只需在三条路线的基础上补查两件事：

- **先核模型注册与层内直绑**：上游没有该模型骨架时，先看 `vllm_ascend/models/__init__.py` 确认架构名注册到了哪个子目录（例如 `GLM-5.3-Flash` 在 `v0.34.0` 起已按模块拆入 `models/glm5next/`），再检查模型层内部是否绕过平台通用映射表、直接绑定了私有注意力后端。双机 16 卡异构模型如何走通七站与算子分派的完整实录，可直接对照 [GLM-5.3-Flash 昇腾平台接线与运行器实录](glm-5-3-flash-ascend-runtime.md)。
- **留意跨机数据并行的“空批陪跑”与集合通信超时**：在多机数据并行叠加专家并行时，即便某台机器当前没有分到新请求，每一步也要跑空批次陪着进出跨机 `HCCL`（昇腾集合通信库）集合通信。因为集合通信要求全员到齐，只要任意一张卡卡死或慢半拍，其余等待方就会陆续报建链或执行超时——所以**最先吐出超时的那张卡往往只是调查入口，需要把全组各卡的同步日志摆在一起找真正掉队的节点**（排查多卡首错定位可对照 [推理排障总纲](inference-troubleshooting.md) 与 [昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。

## 双仓读码与跨版排查核对

| 读码 / 排查常见踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 正确核查姿势 |
|---|---|---|
| **对着本地工作树 `grep`，结论和线上镜像对不上** | 本地工作树分支与容器实际安装的 git 提交不一致，甚至差了目录迁移 | 用 `git show <提交号>:<路径>` 锁死 `vllm` 与 `vllm-ascend` 双仓提交号再读 |
| **传了 `enable_flashcomm1: true` 却没进序列并行** | 不满足 MoE 序列并行或稠密 `Qwen3.5` 条件时，只打 `Disabling.` 告警；未开启时才会改写 `all2all_backend` | 沿 `ascend_config.py` 查逻辑或合并、条件分支及下游 `enable_sp` 消费者 |
| **结构化输出出现额外主机传输** | MRV2 对非空 logits 原地应用语法掩码，传输也可能来自请求元数据 | 追踪 `apply_grammar_bitmask` 的输入设备与调用方，用时间线确认实际拷贝 |
| **整图回放的 `synchronize()` 报设备异常，以为图编译坏了** | 昇腾算子异步下发，此前提交的算子出错会憋到 `FULL` 整图同步点才抛出 | 关闭整图改用直跑模式复现，或在同步点前分段定位首个出错算子 |
| **找不到专家负载统计** | 状态属于运行器 | 从 `worker/v2/eplb.py` 追到本批更新位置 |

如需核对跨版本升级对现有启动参数与配置的冲击，可打开 [推理工作台](#/tools) 快速检查；遇到多卡报错日志需要反查首错节点，请对照 [推理排障总纲](inference-troubleshooting.md)；掌握两仓读码后，下一页可直接进入 [新模型适配与自定义算子开发实战](dev-new-model-and-custom-op.md)。

## 对照源码

### 怎么开与固定提交查询命令

阅读方法本身不带运行开关；安装包通过 `entry_points` 登记平台与通用插件入口，进程启动时经 `VLLM_PLUGINS` 过滤并调用成功后生效（入口与源码锚点见下方「源码位置」）。本地工作树常与目标版本不一致，查源码一律锁定双仓提交号（标准 `v0.34.0` 主基线为 `vllm@62d4bc3c` + `vllm-ascend@4fdaeb39`，跨版本演进核对见本节上方「版本差异」切片矩阵）：

```sh
# 在 tools/repos/vllm-ascend 下锁定提交查询（不依赖当前检出分支；对比当前 v0.34.0 窗口 4fdaeb39）
git grep -n enable_flashcomm1 4fdaeb39 -- vllm_ascend
git show 4fdaeb39:vllm_ascend/device/hardware_profile.py
git diff 4fdaeb39 d9945916 -- vllm_ascend/ops/layernorm.py
```

### 会报什么错

下面是按三条路线查源码时最常遇到的关键日志与启动报错（请求各站的运行时报错见[一条请求的代码路径](request-call-chain.md#会报什么错)）：

| 看到的日志或报错 | 说明什么 | 对应路线 |
|---|---|---|
| `FlashComm1 is enabled, but the current config does not support sequence parallelism ... Disabling.` | JSON 或环境变量给出了开启意图，但并行拓扑或模型族不满足序列并行要求，仅打印告警（不改写 `all2all_backend`） | 路线二 · 派生校验 |
| `enable_balance_scheduling only supports PD-mixed mode ...` | 开启均衡调度但存在非 `kv_both` 的 KV 传输配置，启动阶段即抛异常拒绝 | 路线二 · 平台拦停 |
| `recompute_scheduler_enable is ignored on PD-disaggregated P nodes ...` | PD 分离预填充节点上传入重算调度，平台告警并将其静默改回关闭 | 路线二 · 平台改写 |
| `recompute_scheduler_enable can only be enabled on PD-disaggregated D nodes ...` | 非 PD（混部/未配 KV 传输）节点强开重算调度，平台校验直接报错退出（PD 的 P 节点走上行告警关闭分支） | 路线二 · 平台拦停 |

### 源码位置

正文以 `vllm-ascend@4fdaeb39` 与 `vllm@62d4bc3c` 为准，和 `main` 的差异见版本切片。

- **插件入口、上游执行器与硬件档案**：安装包 `entry_points` 声明见 `setup.py`[C1]，`register()` 与 `register_model()` 入口见 `vllm_ascend/__init__.py`[C2]；上游 `Executor` 分发基类见 `vllm/v1/executor/abstract.py`[C3]；芯片能力档案 `HardwareProfile` 与 `get_current_hardware_profile()` 见 `vllm_ascend/device/hardware_profile.py`[C4]。
- `prepare_inputs` 组装批次[C5]，`execute_model` 执行前向[C6]。`sample` 原地应用语法掩码[C7]，负载状态见[C15]。
- **路线二（配置合并与平台改写）**：`enable_flashcomm1` 两路逻辑或、稠密 `Qwen3.5` 分支与 `all2all_backend` 改写见 `vllm_ascend/ascend_config.py` `derive_and_validate()`[C8]；`enable_balance_scheduling` 与 `recompute_scheduler_enable` 的角色拦停和改写见 `vllm_ascend/platform.py`[C9]。
- 树外算子注册表见[C10]，平台和 Worker 的导入顺序见[C11][C16]。
- **异常同步点与跨版本行为案例**：`ACLGraphWrapper.__call__` 在 `FULL` 模式、非合并 EAGLE 草稿且未开 `enable_enpu` 时调用 `current_stream().synchronize()` 见 `vllm_ascend/compilation/acl_graph.py`[C12]；`AscendRMSNorm.forward_oot` 的融合分支与内置回退见 `vllm_ascend/ops/layernorm.py`[C13]；两仓阅读线索快照见[S14]。
- **口径与证据边界**：七站划分、三条追查路线与 A/C 手算示意属于教学组织方式，源码中并无同名枚举[A]；`AscendRMSNorm.forward_oot` 两版分支一致为直接对照固定提交源码得出[D]；以上均为静态读源核验范围，不含真机耗时采集或实跑故障复现，不可替代现场日志与最小复现实验[I][!]。
