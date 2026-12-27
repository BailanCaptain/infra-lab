---
id: vllm-platform-interface
title: Platform：硬件适配的接口契约
type: concept
legacyAnchors:
  主机内存设备显存和-token-预算怎样分账: 三种容量分别限制什么
  常见误解: 平台校验之后谁还会改配置
  生产边界与防坑速查表: 从平台选择到设备初始化的故障定位
  放到-glm-双机请求到来前平台先做什么: 启动时平台如何把配置交给执行器
  复杂异构实战对照glm-双机启动时的平台问答: 启动时平台如何把配置交给执行器
  本部署里-npuplatform-具体回答了哪几件事: npuplatform-在启动链路里具体交出什么
summary: >-
  Platform 约定上游 vLLM 怎样询问硬件能力、校验配置并索要执行组件；本页以 v0.30.0 主基线沿服务启动全流程分清平台、Worker 与模型的职责，理清惰性仲裁规则及主机内存、设备显存与 token 预算的区别。
aliases:
  - Platform
  - current_platform
  - 平台抽象
  - platform_plugins
  - 硬件插件接口
  - OOT
  - 平台契约
  - UnspecifiedPlatform
chapters:
  - '07'
order: 70
sources:
  - 'https://docs.vllm.ai/en/v0.23.0/design/plugin_system/'
  - >-
    raw:sha256-40eab395fbb374101ebfaf76ed8f1ca73256d795704965948146abde69fc2992.md#L1-L1384
  - 'vllm@ced6857a:vllm/platforms/__init__.py#L176-L320'
  - 'vllm@ced6857a:vllm/platforms/interface.py#L134-L1337'
  - 'vllm@ced6857a:vllm/platforms/cuda.py#L225-L615'
  - 'vllm@ced6857a:vllm/config/vllm.py#L1842-L1865'
  - 'vllm@ced6857a:vllm/v1/executor/multiproc_executor.py#L690-L702'
  - 'vllm@ced6857a:vllm/engine/arg_utils.py#L2719-L2760'
  - 'vllm-ascend@c09d3e20:vllm_ascend/__init__.py#L72-L76'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L89-L535'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1036-L1380'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L567-L1292'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L42-L52'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: vllm-v1-shape
    kind: builds-on
    note: 先看请求调度与设备执行如何分工，再定位平台接口
  - to: vllm-ascend-overview
    kind: builds-on
    note: 先从插件总览看清五个扩展点的分工，再深入平台层的方法契约与仲裁规则
  - to: platform-plugin-registration
    kind: builds-on
    note: 继续追踪当前平台如何从已安装插件中被发现和选中
  - to: hardware-devices
    kind: builds-on
    note: 分清软件设备、板卡和服务器，理解平台报告的设备身份
  - to: device-memory
    kind: builds-on
    note: 分清主机内存与设备显存的账目边界，理解设备总内存查询与运行时显存画像的分工
contradicts: []
updated: '2026-12-03'
origin: gap
rawSources:
  - >-
    raw/sha256-394d434148e7b68b9d5d740e20e781d862faf90bbdfc3128480e86c400ec7ce1.md
  - >-
    raw/sha256-40eab395fbb374101ebfaf76ed8f1ca73256d795704965948146abde69fc2992.md
---

## 换一种设备，vLLM 怎样知道该用哪套实现？

把同一个推理服务从 GPU 换到昇腾 NPU（神经网络处理器），谁来回答这张卡支持什么精度、该创建哪种 Worker、什么时候能读到显存容量？vLLM 把这些问题交给平台接口，设备实现再给出具体答案。

**`Platform` 就是上游框架与硬件适配代码之间的接口契约。** 你可以把它看成一张**固定题目的启动问卷**：上游 vLLM 只负责按统一格式提问（芯片叫什么、怎么选可见卡、每张卡派谁执行、多卡通信找谁），不同硬件各自交出一份答卷。启动时一旦选定答卷，每张卡上的单卡执行器（Worker）就按这份答案装配环境；请求到来后，模型与算子再在加速卡上把词元（token，模型处理的最小文本切片）变成向量，完成矩阵乘与注意力计算。

```wiki-diagram
file: platform-hooks
```

看图能把角色一次分清：左侧是硬件无关的上游主流程，右侧两列是同一组问卷的两份答卷。换一种芯片，只是把选中的那一列答卷从英伟达 CUDA 换成昇腾的 [NPUPlatform](npu-platform.md)，左侧提问和装配的逻辑一行不动。`Platform` 基类只是约定“有哪些问题要回答”，并不是请求路上要多经过的一道中转站——运行时上游直接调用选中平台的方法，拿到的“实现类路径”只是告诉上游该去哪里把真正的执行组件实例化出来。

## 为什么需要这层接口，代价在哪里？

把硬件差异收拢进一张问卷，上游核心就能保持“只提问题、不写具体芯片答案”，而仓库外独立维护的硬件插件（业内简称 **OOT**，Out-of-Tree，即不改上游源码、以独立安装包形式接入的适配层）也有了清晰、稳定的对接入口。

对照英伟达与昇腾对同一组关键问题的回答，就能立刻看懂这套契约在管什么：

- **芯片类型与框架分派键叫什么**：英伟达 CUDA 平台答 `cuda`（PyTorch 按 `CUDA` 分派键把张量计算交给 GPU 驱动），昇腾平台答 `npu`（PyTorch 按扩展分派键 `PrivateUse1` 把计算路由到昇腾后端）。
- **用哪个环境变量圈定当前进程能看见的卡**：英伟达用 `CUDA_VISIBLE_DEVICES`，昇腾用 `ASCEND_RT_VISIBLE_DEVICES`。
- **自动模式下每张卡派谁上场干活**：英伟达指派上游 GPU Worker，昇腾指派 `NPUWorker`。
- **多卡并肩运算时找谁传数据**：英伟达交出对接 NCCL（英伟达集合通信库）的 `CudaCommunicator`，昇腾交出对接 HCCL（华为集合通信库）的 `NPUCommunicator`。

顺手提醒一个读源码时极易踩空的细节：上游 `Platform` 基类里留了 `dist_backend`（分布式通信后端名称）这个属性，CUDA 平台直接填了 `nccl`；而昇腾 `NPUPlatform` 并没有填这个属性，`"hccl"` 这个名字是由 `NPUWorker` 在初始化通信组时直接传进去的，平台只负责交出 `NPUCommunicator` 类路径。判断某个硬件行为归谁管，别凭直觉猜，要分清它是平台属性、平台返回的类路径，还是 Worker 自己传入的参数。

**这层抽象真正的代价不在推理耗时，而在版本兼容与调用时序。** 平台回答组件路径时只返回字符串或修改配置对象，本身不会触发任何卡间通信或矩阵计算；真正的通信和等待发生在后续 Worker 建组与模型前向阶段（完整调用链见[请求调用链](request-call-chain.md#vllm-ascend-从六个口子接进-vllm)）。它的代价是契约会随上游演进不断长高——在 `v0.30.0` 主基线下，`Platform` 基类已有 `84` 个方法、上游引用点多达 `1,498` 行（跨越 `496` 个文件），到了 `main`（`vllm@65ada0c4`）更扩至 `101` 个方法、`2,154` 行引用（`714` 个文件）。只要上游改了方法签名、调用先后或返回值约定，外部硬件插件就必须同步对齐。

| 组件 | 在推理链路里负责什么 |
|---|---|
| `Platform`（平台） | 报告硬件身份与能力，校验并补齐配置，给出设备实现类路径 |
| `Worker`（单卡执行器） | 绑定单张加速卡，建立多卡通信组，加载权重并测量可用显存 |
| `Runner`（模型运行器） | 把本轮调度计划打包成输入张量，管理跨步状态并驱动前向计算 |
| 模型与算子 | 用权重和缓存完成矩阵乘法、注意力等真正消耗算力的运算 |

把“选后端”和“跑后端”拆成两个阶段也很关键：注意力机制负责让当前 token 从历史上下文中提取相关信息，而**注意力后端**是它在特定芯片上的具体算子实现。平台把后端类路径交给上游时，连一行矩阵运算都还没开始。

## 当前平台是怎么选出来的？

真实部署环境里经常会出现尴尬局面：机器上插着昇腾卡、却想临时跑纯 CPU 单元测试；或者同一个 Python 环境里不小心装了两套硬件插件；又或者干脆在一台没有加速卡的普通笔记本上导入了 `vllm`。如果选平台没有铁律，引擎要么报错不明不白，要么悄悄选错硬件。

**常规启动时，上游会先看你有没有强制点名跑 CPU；若没有，就在同一轮里逐个探测 `5` 个内置硬件候选（`tpu / cuda / rocm / xpu / cpu`，对应谷歌 TPU、英伟达 CUDA、AMD ROCm、英特尔 XPU 与通用 CPU）以及全部已安装的外部硬件插件，再按固定优先级仲裁出唯一赢家。** 在 `v0.30.0` 主基线下，只要环境变量显式设了 `VLLM_TARGET_DEVICE="cpu"`，就会跳过加速卡探测直接选中 CPU 平台（在装有 `zentorch` 加速库的 AMD Zen 处理器上会选 `ZenCpuPlatform`，否则选 `CpuPlatform`）。

```wiki-diagram
file: vllm-platform-interface-fig-contract
```

除了显式指定 CPU 的直通分支，平台仲裁严格遵守四条规则：

1. **恰好有 `1` 个外部插件激活**：它直接胜出，压过所有内置候选。昇腾环境走的就是这条路——哪怕机器上同时存在其他内置探测结果，也不会和它抢位置。
2. **没有外部插件激活，且恰好有 `1` 个内置候选激活**：选中这唯一的内置候选。
3. **同一优先级出现 `2` 个及以上候选同时激活**：立即抛出 `RuntimeError` 停机，绝不替你瞎猜。（只要已有唯一的外部插件胜出，内置候选内部即便多于一个也不会触发冲突报错。）
4. **外部与内置加起来是 `0` 个候选激活**：退回兜底占位类 `UnspecifiedPlatform`。此时不会立刻报错，让纯文档生成、静态检查等无卡场景还能导入模块；但它的设备类型为空，后续一旦走到需要真实加速卡的步骤就会失败。

这里藏着一个初学者最容易误判的事实：**所谓“候选激活”，只意味着探测入口返回了一个非空的类路径字符串，绝不等于加速卡和驱动已经正常可用。** 昇腾插件的入口函数根本不去查硬件，而是无条件直接返回 `NPUPlatform` 的类路径，仲裁胜出后再调一次入口拿到字符串并实例化。因此“日志里看到昇腾平台已激活”只说明插件装对了，不代表 NPU 驱动、固件或卡状态没问题；同时，选中后的二次调用、类导入或实例化如果抛错，不会像首轮探测异常那样被吞掉。

另外，整个平台仲裁采用**懒加载**（延迟到首次访问 `current_platform` 这一进程内全局单例时才执行并写入缓存）。原因很实在——是一个典型的“先有鸡还是先有蛋”问题：外部插件必须先 `import` 上游的 `Platform` 基类，才能写出 `class NPUPlatform(Platform)` 子类定义；如果模块刚一导入就把平台锁死，外部插件根本还没来得及亮相。成功解析后，同一进程内后续访问直接读缓存，不再重复探测；但如果某次解析或构造半路失败，缓存仍为空，后续访问会重新触发尝试。还要记住：通用插件和平台插件之间没有保证谁先初始化，各自入口不能依赖固定的先后顺序。至于插件如何靠安装包入口点被发现、以及白名单环境变量 `VLLM_PLUGINS` 如何过滤，归注册层负责，见[插件发现与模型注册](platform-plugin-registration.md#发现过滤激活)。

## 三种容量分别限制什么

看到启动日志中的 `2,048`，先看单位。每步的 token 预算限制调度量，无法据此推断单个缓存块有多大。启动早期查询 `get_device_total_memory` 失败，也可能只是设备尚未初始化。

其实 **CPU 侧主机内存、加速卡侧设备显存（HBM，高带宽显存）和每轮调度 token 预算**回答的是三个互不替代的问题。这里提到的 **KV cache**（键值缓存）是模型把历史词元算好的注意力中间结果存下来、供后续逐词生成时直接复用的缓存池，它实打实占的是加速卡显存。

| 资源 | 用途 | 范围 |
|---|---|---|
| 主机内存（Host RAM） | 请求队列、文本与 token 编号列表、进程间共享内存等 CPU 侧对象（页表、大页与 `/dev/shm` 见[宿主机内存底座与静态大页](host-memory-and-hugepages.md)） | 再大也不能直接算成某张加速卡的可用显存 |
| 设备显存（Device HBM） | 本卡模型权重、前向中间激活、通信缓冲与 KV cache | 不能拿主机空闲内存直接顶替（搬运路径见[设备内存](device-memory.md)） |
| 每步 token 预算 | 调度器这一轮最多允许同时推进多少个输入位置（`max_num_batched_tokens`） | 不是缓存块大小，也不是显存字节数 |

再看冷启动的先后顺序：**先加载权重 → 再塞一批假输入试跑量出激活峰值 → 把剩余显存切给 KV cache → 最后按执行模式预热或录制执行图**。所谓“执行图”（如昇腾 ACLGraph），就是把固定形状下的一串算子提前录成录像带、后面直接整段回放以省去 CPU 逐个下发的开销；如果你强制开启即时逐算子执行（eager 模式，即不录图、每步现发算子），就会跳过录图入口。正因为激活峰值是在录图之前测出来的，**绝不能把后来录图额外吃掉的显存算进前面测得的激活峰值里**。

说到这里，就能彻底解开一个高频疑惑：**为什么服务刚解析命令行参数时，向昇腾平台询问“一张卡总共有多少显存”会故意报错？**

原因是硬件运行库有个脾气：如果在主进程解析参数的极早期就去查 NPU 显存，会顺手把只允许初始化一次的底层 `torch_npu` 运行库提前唤醒，而此时多进程 Worker 甚至还没拉起来，极易引发后续多卡上下文冲突。因此 `v0.30.0` 下的 `NPUPlatform` 做了**守卫式查询**：

- **初始化之前故意拒答**：只要 `torch.npu` 还没初始化，调用 `get_device_total_memory()` 就主动抛出 `NotImplementedError`，提醒上游“现在别碰 NPU 驱动”。
- **上游捕错后只用于挑默认预算档位**：参数解析层捕获这个异常后，把显存临时记成占位值 `0`，顺着三档显存阶梯落入小档默认值（在线 API 服务默认 `2,048` token、离线批量接口默认 `8,192` token；回退档推导见 [NPUPlatform 页](npu-platform.md#默认预算为何不能只看一个数字)）。注意**这只影响你没传 `--max-num-batched-tokens` 时的兜底值**——只要你在命令行显式传了预算值，常规场景下你的设置会原样保留（仅开启序列并行 SP 且 `PCP > 1` 时，`ascend_config.py` 会将显式预算向上取整到 `TP × PCP` 的整数倍）。
- **初始化之后恢复真查询**：等 Worker 把 `torch.npu` 正常初始化完毕，再调同一个接口就会安全读取 `torch.npu.mem_get_info`，返回这张卡真实的显存总字节数（运行时显存调优见[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。而真正分给 KV cache 的块数，永远是在 Worker 加载完权重并实测激活峰值之后才算定，跟早期占位值 `0` 毫无关系。

把这套问答落到 `v0.30.0` 单机启动标准 **`Qwen3-8B`**（`36` 层分组查询注意力 GQA，16 位脑浮点 BF16）上走一遍，画面立刻清晰：进程首次访问 `current_platform` 时，昇腾外部插件作为唯一激活候选胜出并实例化 `NPUPlatform`；解析命令行参数前，准备钩子给全局打好补丁并把 `ascend` 加入 `--quantization` 合法候选；进入配置汇总后，校验钩子对照当前卡的芯片硬件档案（`HardwareProfile`）核对并行与图模式，把自动单卡执行器定为 `NPUWorker`、同构默认缓存块长补齐为 `128`；最后搭建模型 `36` 层网络时，每一层向平台询问注意力后端，平台查通用表统一答复标准昇腾实现 `AscendAttentionBackend`。

## 启动时平台如何把配置交给执行器

**平台只在服务接客之前的启动阶段把硬件适配定下来，随后由执行器与 Worker 把这些决定落地成能接请求的推理进程。** 下面顺着冷启动的时间线，看平台和执行器之间到底完成了哪几手交接。

### 先确定平台，再准备配置

上游拿到当前平台实例后，不会把它独立启成一个后台进程，更不会每来一个 token 重选一次芯片——它就是当前进程里常驻的一个对象，专门在启动期完成“注册选项 → 校验并补齐汇总配置 → 指派执行组件”这三件事。

下图中的 `VllmConfig` 是把模型、并行、缓存、编译等所有选项打包在一起的汇总配置对象。这张图聚焦平台交接这一段；完整的进程拉起与函数调用栈可对照[请求调用链](request-call-chain.md#七站逐站从哪个函数进往下调谁)。

```wiki-diagram
file: platform-startup-contract
```

顺着图里的五个编号一步步往下看：

1. **选定当前硬件平台**：首次访问 `current_platform` 时按前述规则仲裁出 `NPUPlatform` 并写入本进程缓存，供后续所有启动钩子复用。再次提醒：这一步只拿到了类路径，硬件好不好用留给第 4 步起卡时真正检验。
2. **启动前准备与选项登记**：平台准备钩子先打好昇腾全局补丁、准备量化类型，并在命令行解析路径上把 `ascend` 等昇腾选项塞进 `--quantization` 的可选列表。这一步只让命令行解析器认识这个名字；各层矩阵究竟按什么位宽计算，见[量化总览](quantization.md)。
3. **汇总配置校验与补齐**：上游把所有参数汇成 `VllmConfig` 后交给平台检查。平台会核对跨模块组合是否合法（比如均衡调度 `enable_balance_scheduling` 只支持未开 KV 传输或混合部署模式，在显式拆成 `kv_producer` / `kv_consumer` 的分离角色下会直接抛 `ValueError` 拦下），随后就地补齐默认值：常规 Atlas A2 / A3 / A5 卡按硬件档案选中 `NPUWorker`，推理卡 310P 与开启 openEuler Xlite 轻量整图引擎时则走各自专用执行器分支。
4. **单卡执行器起卡并加载权重**：执行器拉起每个 Worker 进程，绑定对应 NPU、传入 `"hccl"` 建立卡间通信组，再把模型权重加载到显存；建层时按需向平台查询注意力后端。
5. **载完权重后微调缓存块并建池**：模型加载完成后，执行器还会再给平台一次机会，按最终选定的注意力后端刷新块大小，随后进入试跑量显存、建 KV 缓存池以及按模式预热或录图。

### NPUPlatform 在启动链路里具体交出什么

把上面抽象的启动问卷落到昇腾平台的具体答复上，每个问题的归属一目了然：

| 上游问的问题 | `NPUPlatform` 在 `v0.30.0` 交出的答案 |
|---|---|
| 平台身份与设备类型 | 外部硬件插件（`PlatformEnum.OOT`），设备类型 `npu`；PyTorch 算子分派键 `PrivateUse1` |
| 限制可见卡的环境变量 | `ASCEND_RT_VISIBLE_DEVICES`（划定当前进程可见的本机卡编号列表） |
| 允许的量化取值 | 向命令行解析器注册昇腾量化选项（如 `--quantization ascend`） |
| 自动模式选哪个单卡执行器 | 常规卡按 `HardwareProfile.default_worker_cls` 选 `NPUWorker`；310P 与 Xlite 走各自专用分支 |
| 多卡通信器类与后端名 | 平台交出 `NPUCommunicator` 类路径；底层通信库名 `"hccl"` 由 `NPUWorker` 建通信组时传入 |
| 设备总显存有多少 | `torch.npu` 未初始化前主动抛 `NotImplementedError` 防止误唤醒；初始化后读 `torch.npu.mem_get_info` 返回真实字节数 |
| 注意力后端用哪个 | 按是否多头潜在注意力（MLA，把键值压成低维潜向量再算注意力）、稀疏与压缩条件查通用表返回昇腾后端类路径 |

拿不准手里的启动参数组合会不会在平台体检期被拦下或被静默改写，可以直接把命令带入[推理工作台](#/tools)做四版本冲突预检。

### 校验通过后，配置仍可能继续变化

**千万别以为平台校验钩子一返回，整份配置就彻底冻住了。** 在 `v0.30.0` 上游 `VllmConfig` 构造的后半段，`current_platform.check_and_update_config` 跑完之后，引擎还会紧接着依次做完五件事：归一化分段执行图模式、解析并核对多模态输入处理器与视频解码设备、按运行器代际分流执行二代（V2）或一代（V1）模型运行器专属校验（其中 `v0.30.0` 昇腾补丁会在不支持标准 Worker 补丁的兼容硬件档案上直接跳过 V2 校验）、核对性能剖析与采样选项、最后重算编译区间。等 Worker 进程真正把模型载进显存后，还会再触发一次按注意力后端调整块大小的钩子。

因此排查任何启动参数，脑子里一定要分清三份快照：**你在命令行写的值**、**平台校验刚结束时 `VllmConfig` 里的值**、以及**最终被 Worker 和 Runner 吃进去的值**。平台方法里既有只读属性查询，也有带副作用的补丁与选项注册、原地改写配置对象、以及返回类路径——把它们全当成无副作用的只读查询，排障时一定会漏掉真正改写行为的地方。

### 从平台选择走到一个 token 的计算

当服务启动完毕、真正收到第一条用户请求时，选定好的 Worker 和 Runner 接住调度计划：文本在主机 CPU 上切成编号序列，Runner 把本轮编号、位置和缓存槽位整理成设备张量，模型再把编号查表映射成向量，送进各层矩阵乘与注意力算子（单条请求在卡上的完整张量形状流转见[一条请求如何走完前向](one-request.md)）。

最后补一条架构边界：标准同构模型（如 `Qwen3-8B` / `Qwen3-30B-A3B`）的每一层都经平台通用入口 `get_attn_backend_cls` 选后端；但对于同时混排多种注意力结构的异构模型，特定层也可以在层实现内部直接绑定专用后端而绕开平台通用表（完整后端谱系见[注意力后端家族](attention-backend-family.md)；双机异构模型 `GLM-5.3-Flash` 的 `640` 块长豁免、层内私有绑定与历史无条件拒答显存查询归档见[GLM 昇腾平台与运行器实录](glm-5-3-flash-ascend-runtime.md)）。确认某层究竟跑哪份算子，要把层内直绑与平台返回值一起核对。

## 平台校验之后谁还会改配置

平台提供 Python 接口，实际执行算子的是 Worker 和设备后端。基类定义的方法可能留空或抛出不支持异常，要查当前平台的实现。`torch.npu` 初始化前，`v0.30.0` 平台还会主动拒绝总显存查询，以免在主进程提前初始化设备。

通过校验后，上游仍会归一化图模式、校验运行器并重算编译范围。Worker 加载模型后还会调用 `update_block_size_for_backend`。核对稀疏索引器和线性注意力时，要继续查层内绑定的专用后端。

## 从平台选择到设备初始化的故障定位

启动期遇到平台选错、配置拒收或预算缩水，按表定位第一落点（遇到多卡报错日志可对照[推理排障总纲](inference-troubleshooting.md)定位首错节点，改配前可用[推理工作台](#/tools)预检）：

| 线上现象 / 高频踩坑 | 真实根因与边界条件（`v0.30.0` 主基线） | 排查顺序与处置方式 |
|---|---|---|
| **启动直接报 `Only one platform plugin can be activated`** | 环境里同时激活了 `2` 个及以上外部硬件插件（或无外部插件时激活了 `2` 个及以上内置候选），触发平台仲裁硬拦截 | 检查报错列表里的插件名，卸载多余硬件插件，或通过 `VLLM_PLUGINS` 白名单只放行 `ascend` |
| **没有报插件冲突，但后续设备调用全失败** | 外部与内置加起来 `0` 个候选激活，仲裁静默退回空设备占位类 `UnspecifiedPlatform` | 依次核对 `vllm-ascend` 是否正确安装、`entry_points` 元数据是否存在、`VLLM_PLUGINS` 是否误过滤，以及启动 `debug` 日志里是否有探测异常 |
| **未传预算参数时单步吞吐偏低（默认跌到 `2,048`）** | 启动早期 `torch.npu` 未初始化，`get_device_total_memory()` 故意抛 `NotImplementedError`，上游捕获后落入小档默认预算 `2,048`（API 服务） | 生产环境显式传入 `--max-num-batched-tokens`（显式值会覆盖回退档，不受早期异常影响） |
| **PD 分离节点开启 `enable_balance_scheduling` 直接启动失败** | 平台校验限定均衡调度仅支持未配 KV 传输或 `kv_both` 混合模式，显式 `kv_producer` / `kv_consumer` 角色直接抛 `ValueError` | PD 分离部署关闭 `enable_balance_scheduling`，仅在混合节点按需开启 |
| **查 `NPUPlatform` 源码找不到 `dist_backend = "hccl"`** | 昇腾不在平台属性里填 `dist_backend`，而是由 `NPUWorker` 建分布式通信组时直接传入 `"hccl"`，平台只交出 `NPUCommunicator` | 追通信器看 `NPUPlatform.get_device_communicator_cls()`，追后端名看 `NPUWorker.init_distributed_environment()` |
| **在 310P 或开启 Xlite 时误以为一定走 `NPUWorker`** | 自动 Worker 选择读 `HardwareProfile.default_worker_cls`，且满足 `xlite_graph_config.enabled` 与标准补丁能力时切到 `XliteWorker` | 按启动日志确认实际加载的 `worker_cls`，不要仅凭常规 A2 路径反推全部卡型 |

## 对照源码

### 怎么开

Platform 属于框架基础设施，没有独立的性能开关：安装与上游版本匹配的 `vllm-ascend` 后，进程首次访问 `current_platform` 即按惰性解析自动选中 `NPUPlatform`（`PlatformEnum.OOT`、`device_type="npu"`、`dispatch_key="PrivateUse1"`）。

| 契约接口或调用点 | `v0.30.0` 主基线职责 | 对应实现与调用 |
|---|---|---|
| `resolve_current_platform_cls_qualname()` | 显式 `VLLM_TARGET_DEVICE="cpu"` 直通 `CpuPlatform`/`ZenCpuPlatform`，其余同轮探测 5 个内置候选与外部插件，单外部优先 | `vllm/platforms/__init__.py` [C3] |
| `pre_register_and_update(parser)` | 配置构造或命令行解析前准备；昇腾执行全局补丁并向 `--quantization` 注入 `ascend` 等候选 | `interface.py` [C4] / `platform.py` [C10] |
| `check_and_update_config(vllm_config)` | 昇腾按 7 步辅助流水线校验并就地改写配置，随后上游继续归一化分段图、校多模态设备、分流 V2/V1 校验并重算编译区间 | `vllm.py` [C6] / `patch_use_v2_model_runner.py` [C13] |
| `get_device_total_memory(device_id)` | 未初始化 `torch.npu` 时主动抛 `NotImplementedError`（上游捕错落小档默认预算），初始化后读 `torch.npu.mem_get_info` 返回字节数 | `arg_utils.py` [C8] |
| `get_attn_backend_cls(...)` | 按注意力选择条件查表返回昇腾后端类路径 | `interface.py` / `platform.py`（见上） |
| `get_device_communicator_cls()` | 返回设备通信器类路径：CUDA 给 `CudaCommunicator`（平台属性 `dist_backend="nccl"`），昇腾给 `NPUCommunicator`（`"hccl"` 由 `NPUWorker` 传入） | `cuda.py` [C5] |
| `update_block_size_for_backend(vllm_config)` | 多进程 Worker 加载完模型后再次按注意力后端微调块大小 | `multiproc_executor.py` [C7] |

### 会报什么错

- **平台仲裁冲突**：`>=2` 个外部插件激活（或无外部插件时 `>=2` 个内置候选激活）抛 `RuntimeError: Only one platform plugin can be activated, but got: [...]` 直接停机；`0` 候选激活退回 `UnspecifiedPlatform` 占位类，后续设备相关调用才失败。昇腾入口 `register()` 无条件返回类路径字符串，选中后二次调用、导入或实例化若报错会直接抛出，不再被首轮探测捕获 [C9]。
- **早期总显存查询拒答**：`v0.30.0` 在 `torch.npu` 未初始化时抛 `NotImplementedError("NPU total memory is unavailable before torch_npu initialization")`；`arg_utils.py` 的默认预算路径会捕获并落回 `2048` / `8192` 小档，其他无回退调用点会原样传播。
- **配置组合非法**：例如开启 `enable_balance_scheduling` 但 `kv_transfer_config.kv_role` 为 `kv_producer` 或 `kv_consumer` 时抛 `ValueError`；`HardwareProfile` 还会按卡型与 `xlite_graph_config` 决定自动 `worker_cls` 选 `NPUWorker` 还是专用 Worker [C11]。

### 源码位置与口径说明

- **官方设计指南与离线快照**：vLLM 官方 Plugin System 平台插件约束（继承、多进程加载与插件解耦、通用插件与平台插件不依赖固定初始化顺序）见官方文档 [S1]，离线核验底稿见快照 [S2]。
- **显存分配与启动顺序**：`NPUWorker.determine_available_memory` 在载权重后试跑量激活峰值，随后才切 KV cache 并进入 `compile_or_warm_up_model`（`enforce_eager` 跳过录图），通信组建立时由 Worker 传入 `"hccl"`，故录图显存不含在试跑峰值内 [C12][D]。
- **静态统计与边界**：`Platform` 基类四版本方法数（`v0.30.0` `84` → `v0.32.0rc` `89` → `v0.34.0` `93` → `main@65ada0c4` `101`，按 `class Platform:` 至 `class UnspecifiedPlatform` 间四空格 `def` 实点）及 `vllm/` 下 `current_platform.` 引用规模（`1,498` 行 / `496` 文件 → `2,154` 行 / `714` 文件）为源码静态计数 [D]；`Qwen3-8B` 单机启动问答串讲为教学基准设定 [A]。待核：本页聚焦固定提交下的软件接口与调用链，不包含实机 NPU 驱动钩子耗时或主机/设备运行期峰值日志 [I]。
