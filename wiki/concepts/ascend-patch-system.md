---
id: ascend-patch-system
title: Patch 机制：昇腾怎样在运行时换掉 vLLM 的函数和类
type: feature
legacyAnchors:
  落到-glm-双机哪些-patch-真的起作用: 补丁已导入为什么请求仍可能走原路径
  复杂异构实战对照glm-双机上哪些-patch-真的起作用: 补丁已导入为什么请求仍可能走原路径
  为什么非打-patch-不可代价在哪: 为什么不能全靠正式插件接口patch-的分工与四项代价
  两类-patch-各在什么时候哪个进程里生效: 导入时机为什么关乎生死platform-与-worker-两类补丁何时生效
  会报什么错: 补丁失效与版本升级报错核对
  常见误解: 补丁已导入为什么请求仍可能走原路径
  生产边界与防坑速查表: 补丁失效与版本升级报错核对
summary: >-
  运行时补丁把当前进程中的名字指向昇腾实现。顺着导入时机、符号绑定和调用条件，判断一条请求究竟用到了哪些改写。
aliases:
  - patch
  - adapt_patch
  - monkey patch
  - patch/platform
  - patch/worker
  - 补丁机制
  - 猴子补丁
  - 运行时替换
  - 全局补丁
  - Worker 补丁
  - is_global_patch
  - global patch
  - worker patch
  - _ensure_global_patch
  - 运行时适配
  - 运行时适配：补丁、模型注册与算子替换
  - 补丁幂等
chapters:
  - '07'
order: 90
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/__init__.py#L55-L117'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L760-L766'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L530-L543'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L187-L231'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_kv_cache_admission.py#L1-L71'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_distributed.py#L95-L262'
  - 'vllm@62d4bc3c:vllm/plugins/__init__.py#L77-L95'
  - 'vllm-ascend@4fdaeb39:docs/source/developer_guide/Design_Documents/patch.md#L1-L55'
  - >-
    raw:sha256-1f3467f2513e9cc3286abe050d640e58125672d8f76ff1949f3c248ef4196fb9.md#L1-L1773
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/__init__.py#L67-L78'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/__init__.py#L15-L115'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L647-L695'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: engine-processes
    kind: builds-on
    note: 补丁只改当前进程内存里的模块符号表，fork 与 spawn 如何决定各进程何时重打见进程页
  - to: platform-plugin-registration
    kind: builds-on
    note: 插件怎样被发现、四个通用入口里哪三个先补 global patch，在那一页
  - to: npu-platform
    kind: builds-on
    note: 平台准备钩子 pre_register_and_update 属于 NPUPlatform
  - to: balance-scheduling
    kind: builds-on
    note: 被 patch 换上的 BalanceScheduler 在开关关闭时怎样转回上游
  - to: linear-attention
    kind: builds-on
    note: 线性注意力设备实现走 CustomOp 正式登记，不走 patch
contradicts: []
updated: '2026-12-29'
origin: gap
rawSources:
  - >-
    raw/sha256-1f3467f2513e9cc3286abe050d640e58125672d8f76ff1949f3c248ef4196fb9.md
  - >-
    raw/sha256-2f89614e55d0d2d94170fe47e9c2c22535a57d440e5f6fb7151824286b8f03ff.md
---

安装好官方 vLLM 和 `vllm-ascend` 插件后，大部分硬件差异都能通过上游预留的正式插件接口搞定。可推理引擎内部总有一些深水区——比如怎样给键值缓存（KV cache）按昇腾块长分组、怎样给通信组类补上全对全交换能力——上游压根没留插件挂钩。如果为了这几十处改动直接克隆维护一套魔改版 vLLM，每隔几天就要追着上游合并冲突，工程成本会彻底失控。

于是 `vllm-ascend` 采用了一种轻量级办法：**打运行时补丁（monkey patch）**——磁盘上的上游 vLLM 源码一字不改，只在服务启动时把 Python 内存里少数几个函数和类的指向动态换成昇腾版本。

## 昇腾怎样把 vLLM 里的函数换成自己的？

要看懂运行时补丁，先回想一下 Python 在内存里是怎么找函数的。当你导入一个模块（比如 `scheduler.py`），Python 会在当前进程的内存里建一张字典，专门登记「名字 → 函数/类对象」的对应关系。后续代码只要写 `scheduler.Scheduler(...)`，Python 每次都会现场去这张字典里查一遍 `Scheduler` 指向谁。

打运行时补丁，就是在程序刚启动、别人还没来得及调用它之前，直接执行一句赋值语句，把字典里某个名字的箭头掰向昇腾写好的新实现。这就像不拆改原有车站的墙体，只在铁轨分岔口外挂一把黄铜扳道器：拨一下道岔，后面顺着名字开过来的列车就自然切上了昇腾铁轨：

```wiki-diagram
file: ascend-patch-system-plate-rail-switch
```

这套机制只在当前进程的内存里生效，有两个初学者最容易忽略的物理规律：

```wiki-diagram
file: patch-binding
```

1. **只管当前进程的内存，不管兄弟进程。** API 服务前端、调度核心 EngineCore 和每张 NPU 卡上的 Worker 都是独立的 Python 进程，内存里的符号表互不相通。你在前端进程里拨好了道岔，用 `spawn` 新拉起的 Worker 解释器根本不知道，必须自己再拨一遍；即便用 `fork` 复制进程，子进程也只继承分叉那一瞬间的指针快照（详见[引擎有哪几个进程](engine-processes.md#补丁和配置为什么要每个进程各做一遍)与[宿主机内存底座与静态大页](host-memory-and-hugepages.md)）。
2. **消费方可能已经保存了旧引用。** `from module import name` 把当时的对象绑定到本地名字。之后只修改源模块，消费方仍会调用旧对象。例如 310P 的投机解码要把两个模块里的 `SpeculatorCudaGraphManager` 同时指向 `AutoRegressiveAclGraphManager310`。已定义的子类也不会随父类名字的改写自动换父类。

## 为什么不能全靠正式插件接口？patch 的分工与四项代价

上游 vLLM 其实已经为外部硬件留好了三扇正门，绝不是什么都靠打补丁硬撬。在 `v0.34.0` 主基线下跑标准模型（如 `Qwen3-8B` / `Qwen3-30B-A3B`）时，四套接入方式各司其职：

| 接入方式 | 上游有没有留正门 | 现实里负责什么 |
|---|---|---|
| **平台插件** | 有（安装包平台发现入口） | 让 vLLM 一启动就认出昇腾硬件，选中 `NPUPlatform`（见[平台注册](platform-plugin-registration.md#发现过滤激活)） |
| **自定义算子 `CustomOp`** | 有（同名算子注册表） | 把归一化、旋转位置编码、融合注意力或线性注意力算子无缝切到昇腾实现（见[自定义模型与算子](dev-new-model-and-custom-op.md)） |
| **模型注册表** | 有（模型架构映射表） | 把特定模型架构名直接指向 `vllm-ascend` 里的昇腾模型类 |
| **运行时补丁（patch）** | 没留（直接改上游符号或向内部表塞条目） | 接管还没开放扩展口的内部路径：KV 块长与分组协调、调度器入口、通信组类扩展、特定模型配置转换等 |

从动作上看，大部分补丁做的是**改指向**（替换上游的函数、类或方法），少数补丁做的是**塞条目**（向 Hugging Face `transformers` 配置类型表或 vLLM 架构映射表里追加新模型），动作都在模块导入时触发。但走这条捷径要付四项实打实的工程代价：

1. **进程边界容易漏打**：前端生效不等于 EngineCore 和 Worker 生效，必须确保每个进程在合适时机都跑过对应入口。
2. **必须防备副本滞留**：只要上游某个文件提前 `from ... import ...` 了目标函数，补丁少改一处就会静默失效。
3. **强绑定上游内部实现**：一旦上游升级改了函数名、参数列表或内部字段，旧补丁轻则改了个没人调用的空名字，重则导入瞬间直接报 `AttributeError` 崩掉。
4. **报错调用栈不留作案现场**：Python 抛出的调用栈（traceback）只告诉你崩溃那一刻停在哪个函数，完全不记录是谁在启动初期把名字换掉的。

因此，`vllm-ascend` 官方设计文档明确把 patch 定位为**临时过渡脚手架**，而非长期归宿：遵循“能不打就不打、新增必写移除计划、上游合入就立刻拆掉”三条铁律，每条补丁都要在文件头写明 **Why / How / Related PR / Future Plan**。衡量一个版本的补丁健康度，要看它们是否随着上游版本推进不断回归正门，而不是单凭某一天文件数的多少下结论。

## 导入时机为什么关乎生死：platform 与 worker 两类补丁何时生效

补丁要赶在使用方绑定名字之前生效。以 310P 的图管理器为例，若使用方已经导入了原类，只改定义处就会漏掉这条调用路径。反过来，过早在前端进程导入依赖 NPU 设备库的模块，也可能让无卡节点在解析配置时就报错。平台级和 Worker 级分开加载，正好对应这两个时机。

正因为这两类代码**出生时间不同、所在进程不同**，`vllm-ascend` 把补丁硬切成了 `patch/platform`（全局早打）和 `patch/worker`（卡上晚打）两拨，由分流函数 `adapt_patch(is_global_patch=...)` 负责派发：参数为真走平台目录，为假走 Worker 目录。下面这张四层漏斗与三层去重护栏图，把两类补丁从落盘到真正被调用的全流程摊开：

```wiki-diagram
file: ascend-patch-system-fig-lifecycle
```

这两类补丁的本质区别在于**注入时机与进程归属**，而不是改的对象种类——事实上两个目录里甚至都有同名文件 `patch_distributed.py`，一个负责早期的芯片集合通信钩子，一个负责 Worker 建组时的通信组类 `GroupCoordinatorPatch`（补上全对全分片交换 `all_to_all`，见 [All-to-All](collective-communication.md#all-to-all)）。整个冷启动链路上共有四处真实注入点：

| 注入入口 | 触发进程 | 为什么必须在这一刻打 |
|---|---|---|
| **平台准备钩子** `NPUPlatform.pre_register_and_update` | API 前端、`--headless` 无前端启动器、离线脚本 | 解析命令行参数与构建配置前第一时间执行 `adapt_patch(is_global_patch=True)`，赶在 `AscendConfig` 构造、配置校验和调度器导入前换掉符号（也因此早期 `platform.py` 钩子执行时尚无完整 `AscendConfig` 实例可用） |
| **三个通用插件入口**（连接器、模型加载器、服务采集） | API 前端、每个 EngineCore、每个 Worker | 子进程启动不走命令行解析，靠这三个入口首行调用 `_ensure_global_patch()` 帮 EngineCore 补齐全局补丁[^doc-lag]（模型入口不调，见[平台注册页](platform-plugin-registration.md#三个通用入口先补一次全局补丁)） |
| **Worker 构造开头** `NPUWorker.__init__` | 每个 Worker 进程（单卡 `uni` 时在 EngineCore 内） | 检查完编译告警后立刻调 `adapt_patch()` 换掉通信组、图尺寸和运行器补丁，紧接着再注册 `CustomOp`、建 `AscendConfig` 并调基类 |
| **按配置触发的入口** | Worker 构造时 | `adapt_patch()` 导入通用补丁后，`patch_kda_recoverssm` 再结合当前模型配置判断是否需要适配 |

[^doc-lag]: **设计文档滞后提醒**：早期官方设计文档 `patch.md` 的限制小节曾称“EngineCore 默认无法打 patch”，但现行代码早已通过三个通用插件入口（及 `patch_engine_core`）在 EngineCore 子进程内装齐了全局补丁，判断一律以源码为准。

在 `v0.34.0`，`patch/platform` 下有 25 个 `patch_*.py`，`patch/worker` 下有 29 个，共 54 个。平台侧的 `patch_kv_cache_admission` 调整缓存准入，同一层还负责均衡调度和 EngineCore 适配。后者负责通信组、算子和特定硬件的执行差异。标准生成直接使用 MRV2，定位输入问题应从 `worker/v2/model_runner.py` 开始。

导入顺序也会影响结果。`HAS_TRITON` 为真时，先由 `patch_ascend_ops` 绑定 AscendC 实现，再由 `patch_triton` 覆盖 `causal_conv1d_update`。两份文件都加载成功，也只有最后一次绑定决定调用目标。

## 同一个进程里，global patch 为什么只打一遍

细心的读者可能会发现一个看似危险的现象：同一个进程刚启动时，连接器、加载器、服务采集三个通用插件入口都会各自调用一次 `_ensure_global_patch()`，紧接着平台准备钩子 `pre_register_and_update` 又会直接调一次 `adapt_patch(is_global_patch=True)`。连打四遍不会乱套吗？

不会——因为同一个进程内部有三道逐级兜底的去重护栏（对照上图下半部分）：

1. **vLLM 插件加载标记（`plugins_loaded`）**：上游加载通用插件前先把标记置真，再顺序执行放行的入口；若中途抛错，同进程后续再调也不会重试（见[平台注册](platform-plugin-registration.md#发现过滤激活)）。
2. **模块级已打标记（`_GLOBAL_PATCH_APPLIED`）**：三个通用入口里排最先的那一个成功打完全局补丁后把标记置真，后两个入口一进门看到标记就直接返回；哪怕白名单滤掉了一个入口，剩下的两个依然能保底装上补丁。
3. **Python 导入缓存（`sys.modules`）**：只要模块导入成功，Python 就会把模块对象缓存起来，后续再 `import` 同一路径直接返回缓存，不会重跑模块顶层代码。平台准备钩子绕开了前两层标记，正是靠这第三道缓存和 `worker patch` 一样避免重复执行。

**但千万别把“入口去重”当成“补丁本身可以随便重跑”（幂等）。** 很多补丁写成包装器：先用变量记下原函数，再把模块里的名字换成新函数，遇到非目标场景时转调记下来的原函数（例如 `patch_kv_cache_coordinator`）。一旦有人强行清掉缓存让它重跑第二遍，它记下的“原函数”就会变成昇腾包装函数自己，下次一触发回退立刻陷入死循环。因此涉及包装的补丁往往还要自带防重入记号，比如 `PP + MTP` 用模块开关标记、Worker 通信补丁给函数打标签。

这三道护栏全是进程内变量：`spawn` 出来的子进程全部清零重跑，`fork` 出来的子进程则继承分叉瞬间的标记与导入缓存。跨进程传播，见[引擎有哪几个进程](engine-processes.md#补丁和配置为什么要每个进程各做一遍)。

## 补丁已导入，为什么请求仍可能走原路径

排查线上问题时，最容易踩的思维坑就是“在仓库里搜到了某个 `patch_*.py`，就以为线上一定跑的是它”——目录文件数绝不等于热路径执行数。对照前面的四层漏斗，一条补丁从躺在硬盘上到真正改变请求行为，必须连过四道关卡：

**① 文件存在 → ② 入口条件放行并导入 → ③ 模块符号实际替换（含副本） → ④ 请求走到调用点且未回退原版。**

在 `v0.34.0` Atlas A2 标准部署下，每一关都可能把补丁分流掉：

| 关卡与分流类型 | 典型代表 | 为什么没走昇腾新逻辑 |
|---|---|---|
| **第②关未导入** | `patch_mamba_config_310`、`patch_idex_310`、`patch_triton` | A2 不选 310P 专用分支；若 `HAS_TRITON` 为假，Triton 适配也跳过 |
| **第③关导入但不替换** | `patch/platform/patch_distributed` | 模块被导入执行，但内部判断当前卡型为 A2 或不满足替换前提，直接早退不改上游符号 |
| **第④关开关关闭或条件不满足时回退原实现** | `BalanceScheduler`（均衡调度）、`patch_pp_mtp`（`PP=1` 时）、`patch_kv_cache_coordinator` | 符号虽已替换，但在调用期按条件回退原路径：`BalanceScheduler` 检查均衡开关为关后转调父类 `super()`（见 [Balance Scheduling](balance-scheduling.md)）；`patch_pp_mtp` 替换符号后在调用期遇到 `PP=1` 回退原逻辑；`patch_kv_cache_coordinator` 核对缓存组数与配置后经保存的 `_orig_*` 原函数委托回退 |
| **第④关被子类绕过或未触发** | 上游拒绝采样函数、特定模型对齐切分 | 昇腾运行器直接实例化自有子类 `AscendRejectionSampler`，或当前模型没开对齐分块模式，压根不走被换掉的上游调用点 |

如果是跨双机 16 卡的复杂异构模型，哪些进程各自装了哪几组补丁需要逐进程清点——历史双机 19 进程 Patch 装载清单与 `db701c1f` 目录计数已完整归档在 [GLM-5.3-Flash 分册六：冷启动插件接线与 19 进程 Patch 装载清单](glm-5-3-flash-ascend-runtime.md#冷启动插件接线关键-patch-与三项显存扣减)。

## 排查时，怎样确认跑的是哪一份代码

读到一段上游 vLLM 源码，不确定昇腾上实际执行的到底是不是它，按三步查最稳：

1. **先认出报错发生在哪个进程。** 调用栈在 API 前端、EngineCore 还是 Worker 里，直接决定了该去查 `patch/platform` 还是 `patch/worker`；前端进程里补丁打上了，绝不代表 Worker 里也打上了（认进程方法见[引擎有哪几个进程](engine-processes.md#排查时先认是哪个进程)）。
2. **再看调用方怎么拿到这个函数。** 写 `模块.函数()` 现查的看源模块当前绑定；文件顶部写了 `from ... import ...` 的，要看消费方模块里那份副本有没有一起被覆写；如果搜不到补丁，继续顺着模型注册表、子类继承与 `CustomOp` 查（完整读码路线见[怎么读这个仓库](reading-vllm-ascend.md)）。
3. **最后同时核对代码路径与方法解析顺序（MRO）。** 运行期顺着 traceback 找实际执行帧，别只看函数的 `__module__` 属性（某些包装器会刻意把 `__module__` 伪装回上游模块名），要结合源文件路径 `__code__.co_filename` 与类的 MRO 一起确认，必要时对照[调用链页](request-call-chain.md#出问题时判断它停在哪一站)定位请求停在哪一站。

## 补丁失效与版本升级报错核对

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与处置方式 |
|---|---|---|
| **启动直接报 `AttributeError` 或导入中断** | 上游 vLLM 与 `vllm-ascend` 版本不匹配，上游重命名或删除了被补丁引用的符号；通用插件入口外无异常兜底，异常直接中止进程初始化 | 先核对已装 `vllm` 与 `vllm-ascend` 版本配套；若运行自改带后缀版本导致版本分支判错，显式设置 `VLLM_VERSION` |
| **Worker 报 `NotImplementedError`（多注意力层 KV 绑定）** | 该 Worker 进程内 `patch/worker`（如 `patch_bind_kv_cache`）未成功生效，落回了上游仅支持 CUDA/XPU/CPU 的原实现 | 先确认进程归属，再检查该 Worker 的 `sys.modules` 与 `NPUWorker.__init__` 是否正常走过 `adapt_patch()` |
| **改了补丁或加了环境变量，但线上仍跑旧逻辑** | `from ... import ...` 消费方副本未同步覆写，或补丁内部开关为关已首行回退父类，或只检查了前端进程未查 EngineCore/Worker | 在目标进程内同时打印源模块与消费方模块的函数 `__code__.co_filename` 及类的 MRO |
| **同一类在两个模块里行为不同** | 其中一个模块可能仍持有导入时复制的引用 | 检查两个模块里的对象是否相同，再核对导入和替换顺序 |
| **手工重载（reload）补丁模块导致递归爆栈** | 包装型补丁先保存原函数再改绑符号，入口去重不等于补丁本身幂等，重跑会把包装器自身存成“原函数” | 严禁在同进程内对已导入的补丁模块调用 `importlib.reload`，修改配置或代码必须重启进程 |

## 对照源码

### 怎么开

patch 没有全局总开关；在 `v0.34.0` 主基线下，主要入口条件如下：

| 条件 / 开关 | 影响哪些补丁 | 标准 Atlas A2 典型状态 |
|---|---|---|
| `HardwareProfile` 能力表（`STANDARD_MAMBA_PATCH` / `STANDARD_WORKER_PATCHES`） | 区分 A2/A3/A5 标准路径与 310P 专属补丁（`mamba_config_310`、`idex_310`、`spec_decode_310`） | 标准能力位为真（走常规路径） |
| `HAS_TRITON` | 先导入 `patch_ascend_ops`，再导入 `patch_triton` | 以进程实际能否导入依赖为准 |
| `scheduler_config.enable_balance_scheduling` | 决定 `BalanceScheduler` 是否开启均衡调度 | 默认关闭，转调父类 |

### 源码位置与证据索引

- `_ensure_global_patch` 在通用插件中防重[C1]，`adapt_patch` 选择目录[C2]。平台预注册[C3]与 Worker 构造[C4]在不同阶段触发。上游通用插件另有进程内标记[C7]。
- 观察三种改写。滑窗与局部注意力管理器替换准入方法[C5]，通信组改绑为 `GroupCoordinatorPatch` [C6]，310P 的图管理器同步更新两处引用[C10]。设计约定见[S8]。
- 目录计数只统计 `patch_*.py` [D]，是否命中还需检查进程中的对象与实参。
