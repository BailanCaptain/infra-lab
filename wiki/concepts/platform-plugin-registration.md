---
id: platform-plugin-registration
title: 插件发现与模型注册：装上昇腾包后 vLLM 怎样自动接上硬件
type: feature
legacyAnchors:
  放到-glm-双机请求到来前五个入口做了什么: 跨进程的插件注册为什么要各做一遍
  复杂异构实战对照glm-双机启动前的五个入口与-19-次登记: 跨进程的插件注册为什么要各做一遍
  模型入口从架构名找到昇腾的-glm-实现: 模型入口只登记花名册此时既不建层也不读权重
  五个入口分别登记了什么: 三组六个入口分别接管了什么
  历史镜像的五个入口分别登记了什么: 三组六个入口分别接管了什么
  这张清单在本部署被读了-19-遍: 为什么每张卡的进程都要重跑一遍清单
  常见误解: 插件发现白名单与多进程加载排障核对
  生产边界与防坑速查表: 插件发现白名单与多进程加载排障核对
summary: >-
  装上 vllm-ascend 后无需改写 vLLM 启动代码，vLLM 会在每个新进程启动时按约定的组名扫描安装元数据里的扩展清单，依次完成过滤、导入与执行，从而选定昇腾硬件平台并登记定制模型、缓存搬运、权重加载与性能采集能力。
aliases:
  - entry point
  - entry_points
  - vllm.platform_plugins
  - vllm.general_plugins
  - 插件注册
  - VLLM_PLUGINS
  - 平台插件
  - 通用插件
  - platform plugin
  - general plugin
  - IO Processor plugin
  - vllm.io_processor_plugins
  - vllm.stat_logger_plugins
  - vllm.endpoint_plugins
chapters:
  - '07'
order: 50
sources:
  - 'vllm-ascend@4fdaeb39:setup.py#L506-L517'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/__init__.py#L52-L118'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/__init__.py#L1-L149'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L30-L39'
  - 'vllm@62d4bc3c:vllm/plugins/__init__.py#L18-L159'
  - 'vllm@62d4bc3c:vllm/platforms/__init__.py#L240-L325'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L145-L152'
  - 'vllm@62d4bc3c:vllm/entrypoints/pooling/pooling/io_processor.py#L36-L130'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L54-L99'
  - 'vllm@62d4bc3c:docs/design/plugin_system.md#L1-L114'
  - 'vllm@62d4bc3c:docs/design/io_processor_plugins.md#L1-L73'
  - 'vllm@62d4bc3c:docs/design/endpoint_plugins.md#L1-L91'
  - 'https://docs.vllm.ai/projects/ascend/en/latest/index.html'
  - >-
    raw:sha256-740cd35fdf80517d86d351d6e08c577af0401bdeef6fcfd2063f979428492dce.md#L1-L392
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: vllm-v1-shape
    kind: builds-on
    note: 先看 vLLM V1 引擎里哪些核心环节预留了外部扩展口，再回到本页追启动时的插件装载链路
  - to: engine-processes
    kind: builds-on
    note: 插件注册表与防重标记全部驻留在各自进程内存里，多进程启动时前端、引擎核心与计算进程必须各自走一遍
  - to: vllm-ascend-overview
    kind: builds-on
    note: 昇腾适配包整体如何接入 vLLM 生态，本页把启动第一站的安装清单发现与注册过程彻底拆开
  - to: hardware-devices
    kind: builds-on
    note: 平台插件只负责把硬件平台类路径交回框架，真正芯片规格、驱动与运行库就绪见硬件体系页
contradicts: []
updated: '2026-12-29'
origin: gap
rawSources:
  - >-
    raw/sha256-740cd35fdf80517d86d351d6e08c577af0401bdeef6fcfd2063f979428492dce.md
---

当你在一台昇腾服务器上执行完 `pip install vllm-ascend`，接着像平常一样敲下 `vllm serve Qwen/Qwen3-8B` 时，你可能没写过一行 `import vllm_ascend`，命令行里也没有专门传 `--device npu`。**可引擎一启动，居然自动认出了昇腾 NPU（神经网络处理器），还顺手接上了昇腾自带的缓存搬运、权重加载和定制模型实现。**

vLLM 是怎么做到的？它靠的并不是在主仓库里硬写一长串“如果装了昇腾就导入某某文件”的判断语句，而是借用了 Python 打包生态里一张**装包时就写好的“扩展名片清单”**——行业里叫 **entry points（安装元数据入口点）**。

## 装上一个包，vLLM 怎么就会用昇腾了

想象一栋给多家硬件厂商共用的办公大楼：vLLM 是物业总台，英伟达 GPU（图形处理器）、昇腾 NPU、通用 CPU（中央处理器）等硬件适配团队各自独立办公。如果每搬进来一家新厂商，物业都得拆墙重改总台系统，维护成本很快就会失控。

于是物业定了一条极简规矩：**谁搬进这栋楼（把 Python 包安装进当前环境），就在前台留下一张固定格式的登记卡，写清楚“我负责哪个部门（组名）”以及“找谁对接（入口名和函数地址）”。** 当 vLLM 启动时，它根本不需要事先认识 `vllm-ascend` 这个包名，只需要按约定好的组名去前台翻一遍名片，把符合条件的对接函数找出来并逐一调用，外部硬件能力就自动接进来了。

```wiki-diagram
file: plugin-registration
```

顺着图从左往右看，这张清单在**装包那一刻**就已经写进环境的安装信息里了。服务启动时，vLLM 按组名把名片读出来，核心工作立刻分成两条互不依赖的主线：

- **第一条主线选硬件平台**：平台组（`vllm.platform_plugins`）里昇腾只留了一张名片。它回答的问题很简单——“这台机器应该由哪套硬件实现接管？”。它交给 vLLM 的甚至不是建好的平台对象，而只是一串**类路径文字**（指向昇腾的[平台实现](npu-platform.md) `NPUPlatform`），等框架最终拍板选中它以后再真正导入代码。
- **第二条主线填功能花名册**：通用组（`vllm.general_plugins`）里的四个入口则会当场执行。它们分别把昇腾定制的键值缓存（KV，推理时保存历史词元中间状态的数据结构）跨实例搬运连接器、权重加载器、服务级性能采集配置，以及昇腾专属模型实现写进引擎内部对应的注册表里。在 `v0.34.0` 主基线中，昇腾包还额外留了第三张独立名片（`ms_service_metric.providers`），专门给外部监控系统拉取服务级指标，三组加起来正好六个入口。

这两条主线落在引擎里完全不同的位置：平台入口决定**当前进程唯一生效的那套硬件实现**，通用入口往**几张内部注册表里追加条目**，二者之间**没有规定谁先谁后**。另外要注意，名片跟着当前 Python 环境的安装目录走：在同一环境装好包，下一次新起的进程就能扫到；卸掉包，新进程就再也看不见它，但已经跑起来的旧进程内存不会因为你事后卸载就自动回滚。

## 为什么要绕安装清单这一圈，代价是什么

把扩展入口收进安装元数据，最大的好处是解耦：vLLM 主仓库不用为每款芯片硬编码分支，用户在昇腾机器上直接沿用标准 `vllm serve` 命令就能跑起来（包括开启昇腾量化参数 `--quantization ascend`）。不过需要说明，插件接入并不代表完全不触碰上游逻辑——在必要位置，昇腾仍会通过[运行时补丁机制](ascend-patch-system.md)把部分框架函数替换成昇腾版本。

这种“前台翻名片”的机制非常灵活，但在真实排障时，初学者最容易踩中它带来的三个隐形代价：

1. **名片递上去了，不代表机器上真有 NPU**：昇腾的平台入口只要被放行并成功调用，就会**直接交回昇腾平台类路径，根本不先去探测这台机器上到底有没有插昇腾卡**。在没有显式要求跑在纯 CPU（环境变量 `VLLM_TARGET_DEVICE="cpu"`）的常规场景下，vLLM 又规定“只要有且仅有一个外部硬件插件激活，就压过所有内置平台”。所以看到日志里选中了昇腾平台，只说明插件激活了，绝不证明驱动、运行库和芯片卡都已就绪；如果你想在同一套 Python 环境里切回别的硬件，必须在启动前卸掉昇腾包，或者用白名单把它排除在外。
2. **扫到名片了，不代表真正登记成功**：从“翻出名片”到“把模型权重装上卡”其实隔着四道完全独立的关卡。代码导入失败时框架会打日志跳过，而通用函数执行中途抛错则会直接打断启动，且同一进程里的防重锁一旦合上就不会自动重试。因此绝不能凭 `pip list` 里能看到包，就断定所有入口都已经跑通。
3. **每个新拉起的子进程都要自己走一遍**：内存里的注册表和防重锁都无法跨独立进程自动共享。在命令行默认采用的独立子进程拉起方式（`spawn`，每个子进程都重新启动一个干净的 Python 解释器）下，对外接请求的前端服务进程、负责调度的引擎核心进程（EngineCore）以及每张卡上的计算进程（Worker）都得各自把安装清单重扫一遍；如果前端起来了但某张卡上的子进程环境路径或依赖出了偏差，一样会半路栽跟头。

把下面这四个容易被混成一团的动作彻底拆开，排查启动报错时立刻能少走一半弯路：

| 阶段动作 | 什么时候发生 | 真正干了什么、拿到什么结果 |
|---|---|---|
| 发现清单 | 进程走到对应初始化入口时 | 只扫描安装元数据拿到入口名和目标地址，还不导入任何插件代码 |
| 加载入口 | 通过白名单筛选之后 | 导入目标模块、取出可调用的函数对象；模块顶层代码在此刻执行 |
| 执行注册 | 紧接着调用取出的函数 | 平台组交回类路径字符串；通用组把连接器、加载器、模型映射写进注册表 |
| 加载模型 | Worker 建好卡间通信域之后 | 真正实例化神经网络层并把权重从磁盘读进显存，见[显存与模型加载](device-memory.md) |

### 发现、过滤、激活

把“发现 → 过滤 → 导入 → 执行”这四道关卡连同每一步出错后的真实后果画在一起，就能一眼看清“卡在某一关到底会静默跳过还是立刻停机”：

```wiki-diagram
file: platform-plugin-registration-fig-discovery
```

- **第一关：发现（只查目录不跑代码）**。vLLM 调用 Python 标准库 `importlib.metadata.entry_points` 按组名查询当前环境里登记的条目。这一步只是翻阅磁盘上的安装说明书，哪怕插件包里面有语法错误或缺少底层依赖，这一关也不会报错。
- **第二关：过滤（白名单只认精确入口名）**。环境变量 `VLLM_PLUGINS` 像门卫手里的放行名单：不设置这个变量，所有扫到的入口全部放行；一旦设置了，框架就会拿**具体的入口名**（比如 `ascend`、`ascend_model`）去逐字精确比对，**绝不认 Python 包名，也不认 `all` 这种通配词**。很多人在排错时顺手写了一句 `VLLM_PLUGINS=all`，结果因为没有任何插件真的叫 `all`，反而把所有合法入口全挡在了门外。
- **第三关：导入（有异常兜底，失败会悄悄跳过）**。通过过滤的条目逐个执行加载并导入对应 Python 模块。框架在这一层套了异常捕获：如果某个包依赖缺失导致导入失败，它只打印一条带堆栈的 `Failed to load plugin` 日志，然后跳过这个插件继续往下启动。如果你没盯紧日志，很容易误以为启动正常，其实已经悄悄退回别的平台了。
- **第四关：执行（平台探测容错，通用执行硬停机）**。拿到函数对象之后，两组做法截然不同：
  - **平台组**：在不显式指定 CPU 目标时，框架先逐个试探内置平台候选与外部插件，只要返回非空字符串就记为“已激活”；这一轮试探允许抛错并记日志忽略。但如果同时有两个外部平台插件都举手说自己激活了，框架会直接抛出冲突异常停机；如果只有一个外部插件举手，框架会再次调用它取出类路径并导入实例化（这一步不再静默吞错）。如果用户在启动时显式指定了 `VLLM_TARGET_DEVICE="cpu"`，框架则会直接走 CPU 直通通道，避免机房里复用加速卡镜像跑 CPU 任务时被外部插件强行抢走控制权。完整仲裁与缓存规则见[平台抽象接口](vllm-platform-interface.md#当前平台是怎么选出来的)。
  - **通用组**：通用组不存在“挑一家赢家”，而是先把当前进程内的防重锁 `plugins_loaded` 置为真，再把放行的函数按顺序逐个执行。注意两个极易踩坑的细节：**执行循环外层没有异常捕获**，任何一个入口函数抛错都会直接打断当前进程启动；而且因为防重锁在循环开始前就已经合上了，哪怕外层截住了异常再调一次加载函数，同一进程也不会帮你重试。

即便这四关全部绿灯通过，也只说明软件层的“登记与选路”完成了。接下来真正的昇腾驱动检查、芯片运行库初始化、卡号可见性以及[昇腾集合通信库（HCCL）](cann-hccl.md)建组，全都在后面的 [Worker 启动生命周期](npu-worker-lifecycle.md#一张卡上的-worker启动时按什么顺序做准备)里逐项过关。


## 输入输出插件为什么能把一张图拆成多个请求？

除了硬件平台与通用注册，vLLM 还专门为**池化（pooling，一次前向直接产出向量、分类标签或图像分割掩码，而不逐词元生成对话）模型**留了一条扩展通道——**输入输出处理插件（IO Processor）**。常规对话生成模型（如 `Qwen3-8B`）不会走这条路；它解决的是另一类真实工程麻烦：业务方手里往往是一整张高分辨率遥感影像或自定义结构数据，而底层分割模型一次只能吃固定大小的小图块，如果每次都逼着调用方在业务代码里手写切片、并发发请求、再按坐标拼回去，客户端会变得极其臃肿。

把这部分前后处理封装进 IO Processor 插件后，API 服务进程（见[服务入口](api-server-entry.md)）就多了一双“拆包与复原”的手：应用只需提交一份自定义格式的数据，插件在前处理阶段把它拆成若干个标准模型子输入交给引擎计算，等所有子结果算完，再由后处理按原位置拼成一份完整应用结果返回。

```wiki-diagram
file: plugin-io-processing
```

以上图中的方形影像为例（纯教学示意）：一张 `512 × 512` 像素的大图被切成每块 `256 × 256` 的 `A`、`B`、`C`、`D` 四块，提交给 [池化与非自回归模型](pooling-and-non-ar.md)计算：

$$N_{\text{tiles}} = \left(\frac{512}{256}\right) \times \left(\frac{512}{256}\right) = 2 \times 2 = 4\text{ 个模型子输入}$$

| 切片核算项（示意：512 × 512 方图，256 × 256 切片） | 算式 | 结果 |
|---|---|---|
| 每边切片数 | $512 \div 256$ | **2 块** |
| 模型子输入总数 | $2 \times 2$ | **4 个**（收齐后按原编号拼回完整结果图） |

并发推理下，四块未必按提交顺序算完——假设回包顺序变成 `C → A → D → B`，在线服务会严格按输入编号把每块放回原位，**全部收齐后才交给插件拼图**；如果任意一块中途失败缺失，服务会直接报错拒绝拼装，绝不把残缺结果冒充完整图返给用户。切图、读文件与拼图都在主机 CPU 与内存上完成，而模型也要把每一块都完整算完，因此**一次 HTTP 请求绝不等于一次模型推理工作量**。

上手使用和排错时，记住四条实操边界：

- **选哪一个插件**：启动参数 `--io-processor-plugin`（默认 `None`）优先级最高；未显式传入时再查模型 Hugging Face 配置中的同名字段。该插件同样必须通过 `VLLM_PLUGINS` 白名单（开启白名单时记得把 `ascend` 等必需入口一并保留）。
- **在线与离线怎么调**：在线请求发往 `POST /pooling`（传 `model` 与插件自定义结构的 `data`，并非 `/v1/chat/completions`）；离线入口对已配置该插件的 `LLM` 对象调用 `llm.encode({"data": plugin_input}, pooling_task="plugin")`，引擎按 `max_num_seqs × 2` 的窗口分批投喂，并显式拒绝零输入。社区 TerraTorch 地理影像分割正是按这套“切片 → 分块推理 → 原位拼回”流程组织的示意案例（第三方仓库细节未纳入本站本地回归）。
- **别和生成式多模态混为一谈**：前端媒体预处理、[独立渲染器（模板渲染与分词服务）](api-server-entry.md#模板和分词能否拆成一个独立的-cpu-服务)以及按哈希复用视觉编码器（ViT）特征的[多模态视觉编码与特征缓存](multimodal-encoder-cache.md)都服务于生成式对话请求；IO Processor 专用于池化模型的自定义拆包与合并。
- **同步阻塞提醒**：尽管插件接口文档列有异步辅助方法，但在 `v0.34.0` 主基线的在线封装里，服务依然会**同步调用**插件的 `parse_data`、`pre_process` 与 `post_process`（前处理先同步生成子输入，再异步并发渲染）。如果在插件里做重型磁盘读取或耗时 CPU 算子，仍会直接卡住连接处理线程。

### 五种上游插件组交给 vLLM 的东西不同

除了昇腾额外为外部监控提供的 `ms_service_metric.providers`，上游 vLLM 在 `v0.34.0` 中一共定义了五种标准入口点组。它们都写在安装包元数据里，但**返回的东西、生效的进程范围以及默认放行策略**完全不同：

| 上游插件组名 | 入口交回什么 | 落在哪类进程与默认放行策略 |
|---|---|---|
| `vllm.platform_plugins` | 函数返回平台类路径字符串（或 `None` 表示不激活） | 所有进程首次读取当前平台时懒解析；未设 `VLLM_PLUGINS` 默认全放行 |
| `vllm.general_plugins` | 无参登记函数，执行时往内部注册表写入条目 | 前端、引擎核心与每个 Worker 启动期各执行一次；默认全放行。除模型、连接器、加载器外，按需查找未知适配器的 [LoRA 查找器（LoRA resolver）](lora.md#请求只写适配器名服务怎样找到权重)也走这组登记 |
| `vllm.io_processor_plugins` | 函数返回输入输出处理类的路径字符串 | 仅主进程/前端，用于池化请求的前后处理拆块与拼回；默认全放行 |
| `vllm.stat_logger_plugins` | 直接交出继承 `StatLoggerBase` 的记录器类 | 仅异步服务主进程消费引擎指标（非规定子类报 `TypeError`）；即使关闭默认文字日志，自定义记录器仍照常工作，见[性能分析中的统计开关](inference-performance-analysis.md#怎么开) |
| `vllm.endpoint_plugins` | 工厂函数，返回要挂载的新 HTTP 路由对象（`EndpointPlugin`） | 仅 API 前端进程；**出于接口暴露安全默认拒绝加载**——未设 `VLLM_PLUGINS`（或设为空串 `VLLM_PLUGINS=""`）时一概跳过，必须显式写入白名单，且 `required_tasks` 为 `None`（不限任务）或与服务支持的任务有交集才会挂载 |


## 跨进程的插件注册为什么要各做一遍

很多人第一次看启动日志都会奇怪：“我在主进程里明明已经看到加载昇腾插件了，怎么后面又冒出好几遍一模一样的登记日志？”根源在于操作系统进程隔离：Python 里的模型注册表、连接器字典和防重锁都住在**各自进程的私有内存**里，不会自动跨进程同步。

以单机四卡张量并行（TP4，例如四卡部署 `Qwen3-8B` 或 `Qwen3-30B-A3B`）为例，在命令行默认采用的独立子进程（`spawn`）拉起方式下，整个推理服务至少拆成三类需要知道“硬件平台与模型花名册”的核心进程：直接跑在 `vllm serve` 启动进程里的 **1 个前端接口进程**、负责请求调度的 **1 个引擎核心进程（EngineCore）**，以及分别看守一张昇腾 NPU 卡的 **4 个计算进程（Worker）**。每个新拉起的独立子进程都是一张白纸，因此必须自己走一遍入口点清单：

```wiki-diagram
file: plugin-registration-flow
```

顺着图上下两栏对照，立刻能看清两组插件在触发时机上的本质区别：上半栏的**通用组**挂在三类进程的初始化主线上，一启动就各跑一遍并锁死本进程的防重标记；下半栏的**平台组**则不绑在固定初始化位置，而是等到本进程第一次读取“当前硬件平台”对象时才现场仲裁并写入进程内缓存。如果你想对照历史上更复杂的双机 16 卡异构部署（`1 + 2 + 16 = 19` 个核心进程、`76` 次通用登记），该实录已单独归档至 [GLM-5.3-Flash 分册六](glm-5-3-flash-ascend-runtime.md#冷启动插件接线关键-patch-与三项显存扣减)。

### 三组六个入口分别接管了什么

在 `v0.34.0` 主基线中，`vllm-ascend` 在安装包里一共声明了三组、六个扩展入口，各司其职： 如果日志显示平台探测失败，先看外部插件的 `warning`，再开 `debug` 查内置候选。模型执行使用 MRV2，`_ensure_global_patch` 直接调用 `adapt_patch`。

| 入口名（所在组） | 调用后真正做了什么 | 谁在后面消费它 |
|---|---|---|
| `ascend`（平台组 `vllm.platform_plugins`） | 直接返回昇腾平台类路径文字 `vllm_ascend.platform.NPUPlatform` | 上游平台仲裁器，拍板选中后再导入并创建唯一平台对象 |
| `ascend_kv_connector`（通用组） | 首行先打全局补丁，再登记 KV 缓存与编码缓存传输连接器、权重传输引擎 | 开启预填充/解码分离（PD 分离）或权重传输时按配置挑选实现 |
| `ascend_model_loader`（通用组） | 首行先打全局补丁，再登记三种昇腾专属权重加载器：[Netloader](netloader-guide.md)、大张量加载器 `bigtensorloader` 与跨实例直传加载器 [RFork](rfork.md) | 命令行指定对应权重加载格式时创建加载器 |
| `ascend_service_profiling`（通用组） | 首行先打全局补丁，生成服务级性能采集配置 | 开启服务级性能剖析功能时读取采集配置 |
| `ascend_model`（通用组） | **不打全局补丁**，只向模型注册表追加 `40` 条「架构名 → 昇腾实现类路径」懒映射 | 引擎按模型 `config.json` 里的架构名查找实现类时 |
| `vllm-ascend`（指标组 `ms_service_metric.providers`） | 从 `observability.ms_metrics` 提供服务指标 | 外部可观测性/监控系统拉取服务级推理指标时 |

### 平台入口只交一个名字，不交类

为什么平台入口 `ascend` 费尽周折只返回一个普通字符串，而不是直接 `import NPUPlatform` 把类交出去？答案藏在导入副作用里：昇腾平台模块文件顶部会引入昇腾工具模块，而工具模块在顶层直接执行了 `import torch_npu`（昇腾 PyTorch 底层适配库）。在未显式指定纯 CPU 目标时，vLLM 探测阶段要先逐个询问 5 个内置平台候选与所有外部插件——如果刚询问就被迫导入各家驱动库，哪怕最终没选中它，也会平白拖慢启动甚至在无卡环境触发底层库报错。

只交回一串路径文字，就能把真正导入 `NPUPlatform` 与 `torch_npu` 的动作稳稳推迟到“最终拍板选中昇腾”之后。也要顺便分清另一层误区：**导入 `torch_npu` 本身并不等于已经初始化昇腾设备运行时**；真正容易在多进程分叉前过早拉起设备运行时的操作，是提前调用查显存等设备接口（`v0.34.0` 已在设备查询处设了初始化前守卫，详见[平台实现](npu-platform.md)）。

### 模型入口：只登记花名册，此时既不建层也不读权重

`ascend_model` 做的事情非常克制：它只是把 `40` 条「架构名 → 昇腾实现类路径」的字符串记录写进 `ModelRegistry`（模型注册表），**此刻既不会创建哪怕一层神经网络，也不会去磁盘碰一下权重文件**。

像 `Qwen3-8B`（`Qwen3ForCausalLM`）和 `Qwen3-30B-A3B`（`Qwen3MoeForCausalLM`）这类标准解码器架构，上游 vLLM 已经原生内置，昇腾插件根本不需要重复抄写模型代码，而是靠 `NPUPlatform` 在执行期接管注意力与算子；只有上游尚未收录或需要昇腾专属结构与缓存排布的架构（如 Gemma4、Kimi-K3/KimiLinear、DeepSeek-V4、MiniMax-M3 及各类投机草稿头等），才由 `ascend_model` 登记或覆写到昇腾实现。因此排查模型上线问题时，务必把三步拆开看：

1. **识别配置**：读取模型 `config.json` 并应用必要的配置补丁（见[补丁机制](ascend-patch-system.md#昇腾怎样把-vllm-里的函数换成自己的)）；
2. **定位实现**：注册表按架构名解析出上游原生类或昇腾定制类（完整三路解析顺序见[模型接入指南](ascend-model-onboarding.md)）；
3. **加载权重**：直到 Worker 建好卡间通信域之后，才真正建出网络层并把权重从磁盘搬进显存（见[显存与模型加载](device-memory.md)）。

### 为什么每张卡的进程都要重跑一遍清单

回到上面单机四卡 TP4 的例子（按默认 `spawn` 且入口全部放行计），三个固定调用点分别落在前端参数解析、EngineCore 初始化与 Worker 包装器初始化，共触发 **6 个核心角色进程**各自跑一次通用插件加载：

$$N_{\text{reg}} = 1_{\text{前端}} + 1_{\text{EngineCore}} + 4_{\text{Worker}} = 6\text{ 次（全放行时共执行 } 6 \times 4 = 24\text{ 次通用入口函数）}$$

| 核心角色进程（单机四卡 TP4 默认 `spawn` 示意） | 触发位置与每进程次数 | 通用组加载小计 |
|---|---|---|
| 前端接口进程（直接运行在 `vllm serve` 启动进程内） | $1 \times 1$（组装参数时；命令行（CLI）添参阶段同进程已防重去重） | **1 次** |
| 引擎核心进程（EngineCore） | $1 \times 1$（核心引擎对象初始化首步） | **1 次** |
| 占卡计算进程（Worker，每张 NPU 独立解释器） | $4 \times 1$（每个 Worker 包装器初始化时） | **4 次** |
| **合计**（不含按需拉起的短命懒探测子进程） | $1 + 1 + 4$ | **6 次** |

补充两个常被忽略的细节：第一，如果在无缓存情况下框架需要安全检查懒注册模型的元信息，它还会临时拉起一个短命探测子进程，里面同样会加载一次通用插件；第二，如果改用共享父进程内存的 `fork` 模式，继承条件与默认 `spawn` 不同，不能直接套用这份计数。而**平台组**的防重逻辑也与通用组相反：本进程首次访问 `current_platform` 且缓存为空时才解析并缓存；如果那一次解析或构造半路失败、缓存仍为空，后续访问会重新尝试，而不会像通用组的 `plugins_loaded` 那样在循环前就永久锁死。

### 三个通用入口先补一次全局补丁

细心的读者从上表一定注意到了一个微妙设计：四个通用入口里，**连接器、模型加载器、性能采集这三个入口第一行全都会先调用一次“确保全局补丁已打上”（`_ensure_global_patch()`），唯独 `ascend_model` 不调**。

这绝不是开发者写漏了，而是专门为了解决多进程里的“谁先谁后”难题：在 `spawn` 模式下，新拉起的 EngineCore 子进程并不会走前端命令行的参数准备钩子，可请求调度器偏偏就跑在 EngineCore 里，非常依赖昇腾的全局补丁。于是前三个通用入口各自带上一把进程内防重开关（`_GLOBAL_PATCH_APPLIED`），谁先被调用就由谁把全局补丁一次性补齐，后面两个再调就直接跳过——这样既保证了 EngineCore 里补丁一定就位，又完全不需要假设“平台钩子一定比通用插件先执行”（跨进程补丁传播全貌见[引擎有哪几个进程](engine-processes.md#补丁和配置为什么要每个进程各做一遍)）。至于 `ascend_model`，它只往注册表里塞字符串映射，压根不依赖被补丁改写过的调度器与引擎，因此不调补丁恰恰保持了最小副作用。


## 插件发现、白名单与多进程加载排障核对

改动 `VLLM_PLUGINS`、`VLLM_TARGET_DEVICE` 或跨版本升级前，建议先打开 [推理工作台](#/tools) 核对环境变量冲突与跨版本行为变化；实际启动卡壳时，按下面这张分层排查表对号入座：

| 排障现象或生产场景 | 真实根因与代码门禁 | 首选处置方式 |
|---|---|---|
| 装了 `vllm-ascend`，平台却没选中昇腾或落到 `UnspecifiedPlatform` | 安装在了别的 Python 虚拟环境、白名单漏写 `ascend`，或模块导入失败被外层异常捕获静默跳过 | 核对当前解释器的 `importlib.metadata.entry_points`，检查 `VLLM_PLUGINS` 并在启动日志里搜索 `Failed to load plugin` |
| 误把 `VLLM_PLUGINS=all` 当成“全开”，或只写 `VLLM_PLUGINS=ascend` 致通用插件失效 | `VLLM_PLUGINS` 对所有插件组按具体入口名逐字精确匹配，不认包名也不认 `all`；若只写 `VLLM_PLUGINS=ascend`，虽然激活了平台插件，却会把 `vllm.general_plugins` 里的 `4` 个昇腾通用入口一并过滤掉 | 需要全放行时**不要设置**该环境变量；确实要过滤时，须把平台入口与所需的通用入口名（`ascend,ascend_kv_connector,ascend_model_loader,ascend_service_profiling,ascend_model`）一并列出 |
| 报 `RuntimeError: Only one platform plugin can be activated` | 同一环境里同时激活了 2 个及以上外部平台插件（或无外部激活时有 2 个内置平台同时激活）；仅安装未激活不报错 | 卸载多余硬件插件包，或用 `VLLM_PLUGINS` 只放行目标硬件的平台入口名 |
| 机器没有 NPU 却报昇腾运行库错，没有自动退回 CPU/GPU | 昇腾平台入口不探测硬件就返回类路径，且上游规定唯一激活的外部插件压过内置平台 | 跑纯 CPU 任务时显式设 `VLLM_TARGET_DEVICE="cpu"` 直通，或在启动前卸载昇腾包、用白名单排除 `ascend` |
| EngineCore 或某个 Worker 启动半路中断且不重试 | 通用组执行循环外层没有异常捕获，且 `plugins_loaded` 在循环前已锁死，同进程二次调用也不会重试 | 优先排查带堆栈报错的进程日志，重点看前三个调用 `_ensure_global_patch()` 的入口是否缺少依赖 |
| 用白名单删掉前三个通用入口以图“精简启动” | 会丢失 KV 连接器、权重加载器、性能采集及 EngineCore 侧全局补丁路径（也不能仅凭排除就断言其他路径未打补丁） | 非调试排障不要裁剪昇腾默认通用入口；若需定制加载，须逐进程核验补丁与连接器状态 |
| 装了自定义 HTTP 路由插件（`vllm.endpoint_plugins`）却访问 404 | 路由插件出于暴露面安全**默认拒绝加载**，未写进 `VLLM_PLUGINS` 或 `required_tasks` 不匹配都会被跳过 | 在 `VLLM_PLUGINS` 显式追加路由入口名（同时保留原有昇腾入口），并确认当前模型任务与 `required_tasks` 有交集 |
| 池化 IO 插件卡顿或报 `Failed to generate results for all prompts` | 在线封装同步调用插件 `parse_data`/`pre_process`/`post_process`；任意子请求缺失即中止合并；统计插件非子类报 `TypeError` | 把重型磁盘读写（I/O）或 CPU 处理移出同步热路径，核对全部分片返回完整，统计记录器确保继承 `StatLoggerBase` |

## 对照源码

### 怎么开与关键代码链路

- **昇腾三组六入口与实现细节**：`v0.34.0` 基线在 `setup.py` 的 `entry_points` 中声明 `vllm.platform_plugins`（`ascend`）、`vllm.general_plugins`（`ascend_kv_connector`、`ascend_model_loader`、`ascend_service_profiling`、`ascend_model`）与 `ms_service_metric.providers`（`vllm-ascend`）三组共六个入口 [C1]。`vllm_ascend/__init__.py` 中 `_ensure_global_patch()` 用 `_GLOBAL_PATCH_APPLIED` 做进程内幂等并调用 `adapt_patch(is_global_patch=True)`；`register()` 仅返回 `"vllm_ascend.platform.NPUPlatform"`；前三个通用入口首行均先补全局补丁再登记对应连接器、加载器（`bigtensorloader` / `Netloader` / `RFork`）与性能采集配置，唯独 `register_model()` 不补丁 [C2]，直接转调 `vllm_ascend/models/__init__.py` 向 `ModelRegistry` 写入 `40` 条架构字符串懒映射 [C3]。平台模块引入的 `vllm_ascend/utils.py` 在模块顶层 `import torch_npu` [C4]，由此推知平台入口“只交类名不交类”可将运行库导入推迟到平台仲裁落定之后 [D]。
- **上游发现、白名单过滤、平台仲裁与五组插件契约**：`vllm/plugins/__init__.py` 定义五组插件常量；`load_plugins_by_group()` 通过 `importlib.metadata.entry_points` 扫描、`VLLM_PLUGINS` 按入口名精确过滤，并在 `plugin.load()` 外层捕获异常仅打印 `Failed to load plugin` 日志跳过；`load_general_plugins()` 先将模块级 `plugins_loaded` 置真再无 `try` 顺序执行各函数；`load_endpoint_plugins()` 默认拒绝未在 `VLLM_PLUGINS` 显式列出的路由插件，且校验 `required_tasks` 交集 [C5][S10][S12]。`vllm/platforms/__init__.py` 的 `resolve_current_platform_cls_qualname()` 在显式指定 `VLLM_TARGET_DEVICE="cpu"` 时直接返回 CPU 平台，常规场景下探测内置候选与外部插件（内置探测异常记 `debug`，外部探测异常记 `warning`）、唯一激活外部插件压过内置、多激活报 `RuntimeError`，由 `current_platform` 懒解析并缓存 [C6]。EngineCore 侧在 `EngineCore.__init__` 开头调用 `load_general_plugins()` [C7]。
- **IO Processor 与统计记录器入口**：`vllm/entrypoints/pooling/pooling/io_processor.py` 的 `PluginWithIOProcessorPlugins` 在线先同步调用插件 `parse_data` / `pre_process` 生成渲染参数，并在 `post_process_online` 兼容旧版 `output_to_response`（打印废弃告警）[C8][S11]；`vllm/v1/metrics/loggers.py` 的 `load_stat_logger_plugin_factories()` 校验每个统计插件必须是 `StatLoggerBase` 子类否则抛 `TypeError` [C9]。昇腾官方文档入口与离线快照供延伸导航对照 [S13][S14]。

### 推导假设与未核边界

- 单机四卡 TP4 的 `1 + 1 + 4 = 6` 个核心进程（`24` 次通用入口调用）计数基于默认 `spawn` 启动方式与源码固定调用点静态推演 [D]；`512 × 512` 图像切四块示例为纯教学示意设定 [A]。
- **待核边界**：本页全部结论依据固定 Git 提交静态核验，尚未纳入实机容器启动日志、实际各子进程导入耗时、`fork` 模式父子内存继承实测，以及第三方 TerraTorch / BART 外部插件仓库的细粒度回归验证 [I]。
