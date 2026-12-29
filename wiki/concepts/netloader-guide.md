---
id: netloader-guide
title: Netloader Guide：新实例怎样从已有 NPU 接过权重
type: feature
legacyAnchors:
  一份权重怎样从热卡走到新卡握手搬运与-10-字节小账: 新卡怎样接收这-10-字节的权重
  量化权重为什么绕不开布局转换三条缓存路径与代价账: 三种缓存方式在哪里转换量化布局
  生产边界与防坑速查表: 如何定位分片配对和传输故障
  glm-双机这套部署会走-netloader-吗: 主模型和草稿通道怎样匹配分片
  复杂异构与多机边界对照ep16-异构分片与-mtp-草稿通道限制: 主模型和草稿通道怎样匹配分片
summary: >-
  当流量洪峰触发弹性扩容、几十个新 NPU 实例同时去共享存储拉取 60–600 GiB 权重时，存储带宽会被瞬间打满。本页讲清 NetLoader
  如何让新实例直接从热实例的 NPU 显存点对点接过同分片权重、握手与 10 字节传输示例、量化布局三条缓存路径、主模型与草稿通道边界，以及与 RFork
  的分工选型。
aliases:
  - NetLoader
  - Netloader Guide
  - NetLoader P2P
  - P2P
  - P2P 权重加载
  - 网络权重加载
  - 网络加载器
  - ModelNetLoaderElastic
  - INT8_CACHE
  - disk_fallback_loader_extra_config
chapters:
  - '08'
order: 35
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/netloader.md#L7-L98'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/netloader.py#L102-L205'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/netloader.py#L435-L735'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/netloader.py#L742-L780'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/utils.py#L24-L57'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/load.py#L25-L99'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/interaction/elastic.py#L315-L525'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/executor/elastic_load.py#L106-L259'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/executor/elastic_load.py#L363-L505'
  - 'vllm@62d4bc3c:vllm/config/load.py#L25-L47'
  - 'vllm@62d4bc3c:vllm/distributed/device_communicators/shm_broadcast.py#L121-L177'
  - 'https://www.hiascend.com/doc_center/source/zh/canncommercial/900/API/hcclug/hcclenvref_07_0005.html'
  - 'https://github.com/vllm-project/vllm/pull/16226'
  - 'https://github.com/vllm-project/vllm/commit/6f0dd93801163a6418695c6dc0b43c516261f55a'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/netloader.py#L72-L94'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/netloader.py#L362-L371'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: cluster-infrastructure-and-storage
    kind: builds-on
    note: 理解多节点并发扩容从共享 NFS/OBS 拉取大权重时的惊群带宽瓶颈，才能看清用卡间网络点对点传权重的工程价值
  - to: npu-worker-lifecycle
    kind: builds-on
    note: 定位 NetLoader 在 Worker 冷启动权重加载阶段的位置，发生在显存画像与 KV cache 分配之前
  - to: quantization
    kind: builds-on
    note: 理解量化加载后处理如何改写权重布局，以及为何需要分清推理布局直传与原始 8 位副本缓存
  - to: tensor-parallel
    kind: builds-on
    note: NetLoader 只搬运已经切好的同号分片，不负责重新切片；分片切法见张量并行页
  - to: platform-plugin-registration
    kind: builds-on
    note: 区分加载器插件已注册可用与启动命令行显式选中 --load-format netloader
  - to: rfork
    kind: alternative-to
    note: 对比 NetLoader 的静态候选来源加临时双卡通信组，与 RFork 的中央 Planner 自动发现、租约防误删及按地址直读
  - to: rfork-config
    kind: alternative-to
    note: 两页分别说明静态 SOURCE 列表与 Planner 自动撮合两套权重复用配置入口
  - to: rfork-transfer
    kind: alternative-to
    note: 对比 2 进程临时 HCCL 逐张量收发与 RFork 登记显存后按地址分批直读的传输差异
  - to: rfork-startup
    kind: alternative-to
    note: 对比两者启动期从已有实例接权与异常回退默认读盘的流程边界
  - to: rfork-lifecycle
    kind: alternative-to
    note: 对比 NetLoader 直接开放监听端口与 RFork 租约归还后才发布为 seed 的生命周期保护
contradicts: []
updated: '2026-12-29'
origin: gap
---

## 扩容踩踏：几十个新实例同时拉 60–600 GiB 权重，为什么把共享存储压垮？

早高峰需要同时启动几十个 Pod（运行服务实例的容器组）。每个新实例都要把 `safetensors` 权重文件加载到昇腾 NPU 的显存。如果它们同时读同一份文件，共享存储要传多少数据？

如果只起一台机器，读盘似乎并不慢；可一旦几十个新实例同时起步，灾难就来了。大模型的权重动辄 **60–600 GiB**（例如中等规模稠密模型约数十 GiB，超大混合专家模型可达数百 GiB），而整个机房往往共用同一套 **NFS**（网络共享文件系统）或 **OBS**（对象存储服务）出口。做一个教学示意算术：假设一套共享存储对外出口带宽是 `10 GiB/s`，模型权重 `120 GiB`——单个实例独享管道只需 `12` 秒就能读完；但如果 `20` 个新实例在同一秒涌向这套存储，共享带宽被均分到每实例仅剩 `0.5 GiB/s`，原本 `12` 秒的读盘瞬间拉长到 `240` 秒（四分钟！）。流量洪峰最需要算力救急的那几分钟，所有新卡却齐刷刷堵在存储门外动弹不得——这就是典型的扩容读盘「惊群效应」（存储底座选型与并发带宽瓶颈见 [大规模推理集群基础设施](cluster-infrastructure-and-storage.md)）。

可换个角度想，这其实特别冤：**就在同一个高速集群里，早就在岗的旧实例 NPU 显存里，已经清清楚楚躺着一模一样的模型权重！** 新实例根本没必要全去挤那根窄窄的共享磁盘水管。

**NetLoader** 正是为此而生的启动期 **P2P**（点对点直传）卡间权重加载器：它让刚启动的新实例绕开共享存储，直接通过高速卡间网络向已经装好权重的在线旧实例要一份同号分片，把参数顺着芯片互联直灌进新卡的 **HBM**（高带宽显存）空位里。这里已经装好权重、对外提供拷贝的旧实例称为 **seed**（权重源实例，在 NetLoader 日志里也叫 server 供方），正在拉取权重的新实例称为接收方（client）；两者在启动完成后都独立对外提供推理服务。

```wiki-diagram
file: netloader-guide-intuition
```

这一步发生在 [NPUWorker 启动生命周期](npu-worker-lifecycle.md) 的权重加载阶段：只有权重全部落位，引擎才会接着估算剩余显存、分配 **KV cache**（保存历史请求注意力结果的显存缓存）并做图捕获预热。等第一个用户请求进来生成 **token**（文本切分后的最小词元单位）时，NetLoader 的搬运早已彻底结束——它**不会在每层前向计算时引入额外通信**。

## 新卡怎样接收这 10 字节的权重

把几十上百 GiB 的数字从一张热卡直接搬进一张空卡，听起来很玄乎，其实和「按货单对暗号、排好队一箱箱搬进空货架」完全一样。在 `v0.34.0` 主基线下，单卡 `Qwen3-8B` 或多卡并行模型每对同分片进程都严格走完四步：

1. **先按配置搭好空货架，认准自己的分片编号**：新实例里每个负责执行模型的 **Worker**（挂载昇腾芯片的工作进程）先在本地显存里按模型结构建好同形状的参数空位。分布式通信里每个进程都有一个全局编号 **rank**（通信进程号），它和宿主机上看到的物理设备号是两回事——同构扩容时，新实例的 `rank 0` 只找旧实例的 `rank 0`，`rank k` 只找旧实例的 `rank k`，绝不跨分片错拿。
2. **用常规网络发消息对暗号与核清单**：接收方先通过 **TCP**（传输控制协议，常规主机网络连接）连上供方开放的监听端口，报出四项身份信息：自己的 `rank`、模型路径精确字符串、**TP**（张量并行，把单个大矩阵拆给多卡合算，见 [张量并行](tensor-parallel.md)）大小和 **PP**（流水线并行，把模型不同层分给不同机器，见 [流水线并行](pipeline-parallel.md)）大小。在 两版中，只要两端走默认推理布局直传，供方还会同步核对缓存模式，并在握手应答里回传一份 **transfer manifest**（张量形状清单），让接收方在真正建高速通道之前先核对每个张量的名字和元素总数（自 `v0.34.0` 起进一步校验张量总数与顺序完全一致）。
3. **拉起临时双卡高速通道，按序直传并同步**：核对放行后，供需双方临时组建一个只含这 `2` 个进程的 **HCCL**（华为集合通信库，负责昇腾芯片间高速传数据）通信组，按照完全一致的参数遍历顺序，逐张量把数据直接发送进新卡显存。对于昇腾硬件常用的分形排布（**NZ**，面向矩阵计算单元的分块排布）张量，发送与接收两侧会自动先转成常规多维排布（**ND**）过通信通道，收到后再原地还原回 `NZ` 排布。全部张量发完后双方执行一次 **barrier**（双端同步栅栏，确保两边都收齐才撤掉临时通道），随后拆除这个临时通信组。
4. **新卡落位后立刻开监听，接力喂下一批实例**：权重收齐的新实例不会干等着——它自己也会开放监听端口，摇身变成新的权重源。这样第一波扩容完成之后，第二波新实例就能同时从多台热实例分流拉取，把「单点读盘」变成「多点接力」。

这里有一条极其重要的安全提醒：**握手核对的是精确路径字符串与并行切分尺寸，并不计算权重文件的内容哈希**。换句话说，如果两台机器上的目录名一字不差（例如都叫 `/models/Qwen3-8B`），但里面放的其实是两批不同微调版本的权重，握手是拦不住的；反过来，哪怕文件内容完全相同，只要一边写 `/models/Qwen3-8B`、另一边写 `/data/models/Qwen3-8B`，握手也会直接拒收。而且 NetLoader 只原样搬运同分片，不会帮你把 `TP4` 自动重切成 `TP8`。

用两个张量演示按遍历顺序填充目标地址。假设某一分片里只有两个张量——一个形状 `[2, 3]` 的 **INT8**（8 位整数，每个数占 `1` 字节）权重矩阵，和一个长度 `[2]` 的 **FP16**（半精度 16 位浮点，每个数占 `2` 字节）逐通道缩放系数。供需两端按同样顺序先搬权重矩阵、再搬缩放系数，搬运不会改数值也不会改切分：

```wiki-diagram
file: netloader-guide-tensors
```

按顺序搬运这两个张量时，实际传输的有效载荷等于每个张量的元素个数乘各自字节宽度之和（教学示意）：

$$V_{\text{payload}} = (2 \times 3 \times 1\text{ B}) + (2 \times 2\text{ B}) = 6\text{ B} + 4\text{ B} = 10\text{ B}$$

| 搬运张量（同分片教学示意） | 形状与数据类型 | 有效载荷计算 |
| --- | --- | --- |
| 权重矩阵 | `[2, 3]`，INT8（每数 `1` 字节） | $2 \times 3 \times 1\text{ B} =$ **6 B** |
| 缩放系数 | `[2]`，FP16（每数 `2` 字节） | $2 \times 2\text{ B} =$ **4 B** |
| **有效载荷合计** | 两端按相同遍历顺序依次收发 | **10 B** |

需要留意的是，这 `10 B` 只是纯粹的参数字节数；真正上线时，建立临时通信组、张量临时连续化以及通信收发缓冲区都会额外占用片上显存。

## 三种缓存方式在哪里转换量化布局

对于未量化的普通浮点权重，磁盘里读出来是什么形状，显存里算的时候大体还是什么形状。但一碰上 [模型量化](quantization.md)（例如 8 位整数量化），情况就变了：模型把原始权重从磁盘读进显存后，还会执行一遍「加载后处理」——把矩阵转置、重排成昇腾分形排布（`NZ`），或者顺手派生出辅助缩放张量。经过这一道加工，卡里最终用来算推理的权重，已经不再等于刚从文件读出来的原始权重了。

如果你把供方已经加工过一遍的权重原封不动发给接收方，而接收方又傻乎乎地再跑一遍加载后处理，矩阵就会被重复转置或二次加工，结果直接算歪。围绕 `INT8_CACHE`（默认均为 `"no"`），NetLoader 提供了三条处理路径：

1. **默认 `INT8_CACHE="no"`（推荐：推理布局直传）**：供方做完加载后处理后，把卡上已经就绪的推理张量登记进形状清单，直接通过卡间网络发给接收方，接收方收齐后不再重复做加载后处理，按清单核对形状视图即可投入使用。这样**既省下了额外的原始权重显存副本，也省了接收端的后处理时间**（早期历史版本不含此直传协议，切勿跨大版本混接）。
2. **`INT8_CACHE="hbm"`（显存保留原始 8 位副本）**：供方在量化后处理之前，先把命中 `INT8_CACHE_NAME`（按子串匹配参数名）筛选规则的原始 8 位整数参数另存一份在 NPU 显存 **HBM** 里；对外发权重时改发这份原始副本，接收方收齐后再自己跑加载后处理。代价是供方显存要额外扛一份原始参数占用（复制显存不足时会尝试降级到主机内存）。
3. **`INT8_CACHE="dram"`（宿主机内存保留原始 8 位副本）**：把这份原始副本改存到 **DRAM**（宿主机内存，跨总线带宽边界见 [主机内存与大页](host-memory-and-hugepages.md)），省下了供方 NPU 显存的常驻占用，但每次给新实例发权重前都要先把数据从主机内存搬回 NPU 显存（即 **H2D**，主机到设备搬运），增加发送时延。

除了缓存副本，还要算清三笔容易被忽略的运行代价：
- **通信缓冲要按两倍留余量**：建立临时通信组需要预留额外片上显存。**CANN**（昇腾异构计算架构）9.0 文档中该环境变量的正确拼写是 `HCCL_BUFFSIZE`（默认 `200 MB`），每条通信域的收发缓冲合计按配置值的两倍计算，若通过域级配置覆盖则以域级为准。不要误写成 `HCCL_BUFFERSIZE`。
- **后台发权重会和在线推理抢带宽**：供方用后台子线程一边发权重、一边继续接在线请求，但两者共用同一张 NPU 的显存带宽和通信链路；高并发下会产生带宽争用，若同时有多个新实例向同一个 rank 拉取，供方监听线程还会串行排队。
- **接收端并不会省掉自己的权重显存**：新实例依然要把完整一份本分片权重保存在自己卡上，NetLoader 省的是「重复读共享存储的时间」，不是显存容量。

## 主模型和草稿通道怎样匹配分片

单卡 `Qwen3-8B` 扩容时，供需两端都只有一个 `rank 0` 主干模型，一对一指明地址就能跑通。但放进多卡并行或带投机加速的实例里，有两条硬规则必须对齐：

- **多卡专家并行（EP）同组机器不能互当供方**：当 `Qwen3-30B-A3B` 等混合专家模型跨多卡切分专家（即 **EP**，专家并行，每张卡只存一部分不同专家）时，同一套实例里不同节点或不同卡的全局 `rank` 不同、持有的专家子集也互不相同，**绝不能让同一套实例里的节点甲去给节点乙供权重**。扩容时必须已经有另一整套同构热实例，让新实例的 `rank k` 一对一指向旧实例的 `rank k`。
- **开启投机草稿层（MTP）后的双通道端口与强制显存缓存**：开启 [多词元预测投机解码](speculative-decoding.md)（**MTP**，额外挂一层轻量草稿模型提前猜后续词元）后，主模型和草稿层拆成两条独立的加载与监听通道——主模型加载完进入草稿通道前会先做进程组同步。若显式设置了基础端口 `LISTEN_PORT`，主通道监听 `LISTEN_PORT + rank`，草稿通道再额外加 `+10000`；因此带草稿层部署必须保证 `LISTEN_PORT + 最大 rank <= 55535`（不指定时随机选空闲端口并重试保证 `<= 55535` 留出余量）。另外，在开启原始 8 位缓存时，只要 `INT8_CACHE != "no"`，草稿供方一律会被强制改写为 `"hbm"`（哪怕你配了 `"dram"` 也会先尝试存进显存）。

把上面讲过的同分片握手与双卡搬运、主模型与草稿通道 `+10000` 端口偏移、`INT8_CACHE` 三条量化缓存路径及两级容错回退整合在同一张全景图里：

```wiki-diagram
file: netloader-guide-fig-p2p-broadcast
```

此外，历史双机 16 卡 `GLM-5.3-Flash` 官方配方默认读盘未启用 NetLoader，其专属 `EP16` 扩容与 `HCCL_BUFFSIZE=1024` 实录已归档至 [GLM-5.3-Flash 昇腾平台接线与执行实录](glm-5-3-flash-ascend-runtime.md#双机冷启动不走-netloader-与-ep16mtp-扩容边界)。

## NetLoader 与 RFork 怎么选？静态点对点 vs 自动租约

很多同学看到这里会问：既然 [RFork](rfork.md) 也是启动时从已有热实例借权重，它和 NetLoader 到底怎么分工？两者解决的是同一类「扩容读盘慢」痛点，但架构思路完全不同：

| 对比维度 | 默认磁盘加载（`DefaultModelLoader`） | NetLoader（本页） | RFork（见 [RFork 总览](rfork.md)） |
| --- | --- | --- | --- |
| 权重来源发现 | 直接读本地盘或共享存储 | **静态显式配置** `SOURCE` 列表里的 `IP:Port` | 由中央 **Planner**（全局协调器）自动发现就绪的 **seed**（权重源实例） |
| 底层传输机制 | 多线程读 `safetensors` 文件 | 每对同分片建 `2` 进程临时 `HCCL` 组逐张量收发 | 接收端登记显存、核验清单后按远端内存地址分批直读 |
| 并发扩容与排队 | 共享存储易触发惊群打满带宽 | 单个源监听线程串行处理连接，多实例同拉会排队 | Planner 统一撮合与分发，适合弹性集群大规模并发扩容 |
| 生命周期安全 | 无供需方依赖 | 供方随时可能下线，传输中断后由接收方回退读盘 | **租约机制**：先领租约再读，读完归还确认后才发布为新源，防源实例提前销毁 |
| 与其他复用能力 | 独立 | 与 `RFork`、[KV Pool](kv-pool.md)（历史缓存池）完全独立，开启一个不会自动打开另一个 | 独立，需部署并维护 Planner 协调组件 |
| 推荐适用场景 | 首个冷启动实例、本地极速盘、或需开启 `EPLB` 的场景 | **拓扑固定的小规模快启扩容**，不想额外部署中央调度服务 | **大规模自动弹缩集群**，节点频繁上下线、需要自动发现与租约防误删 |

## 如何定位分片配对和传输故障

上线前建议先用 [推理工作台](#/tools) 核对启动参数、端口范围与版本行为边界；若扩容期出现握手拒收、清单失配或回退读盘，可结合日志对照 [推理排障总纲](inference-troubleshooting.md) 定位。下表汇总了五个阶段的真实错误边界与常见误区：

| 场景与典型误区 | 真实运行时行为与代码门禁 | 推荐处理与验证动作 |
| --- | --- | --- |
| 装了插件就自动走网络加载？ | 错。插件注册只让加载器可选（见 [平台插件注册](platform-plugin-registration.md)），必须显式传 `--load-format netloader`；未配 `SOURCE` 的首个供方会正常打印提示并走读盘 | 首个冷启动实例不配 `SOURCE` 作为初始权重源，后续扩容实例再填供方地址 |
| 外层配置格式写错或漏写 `"sources"` 键 | `--model-loader-extra-config` 不是 **JSON**（键值对文本配置）对象时构造阶段直接抛 `RuntimeError`；匹配了 `device_id` 却漏写 `"sources"` 键会在进入异常捕获前直接抛 `KeyError` | 配置务必写成标准 JSON 对象，每条来源对象同时保留 `device_id` 与列表型 `sources` |
| 握手失败 vs 卡间传输失败，都会重试下一候选吗？ | **不会！** 仅在 TCP 握手连接或校验失败时继续轮询同一 rank 的下一个候选源；一旦选定供方并结束握手（包括在建 HCCL 前的张量清单校验阶段、以及进入 HCCL 传输后的任意失败），**均不再试剩余候选**，直接清理显存快照并回退 `DefaultModelLoader`（`v0.34.0` 保留 `enable_multithread_load` 等 `3` 项多线程读盘键），且主模型回退后草稿通道自动跳过网络直传 | 为高可用配置多个候选地址应对供方下线，同时把磁盘多线程加载参数一起配好兜底 |
| 开启专家动态负载均衡（`EPLB`）时叠加 NetLoader | 在 `v0.34.0` 与 `main` 中，由于 `EPLB` 在线重绑专家权重会使供方清单失效，入口检测到 `enable_eplb=True` 会**直接禁用网络直传并自动回退读盘** | 开启 `EPLB` 的 MoE 集群预期会走本地/共享读盘，不要误判为网络故障 |
| 照抄旧教程加 `VLLM_SLEEP_WHEN_IDLE=1` 或 `HCCL_BUFFERSIZE` | `VLLM_SLEEP_WHEN_IDLE` 已在上游 PR #28053 中删除并改由 **ZeroMQ**（轻量消息队列）通知等待；缓冲变量正确拼写是 `HCCL_BUFFSIZE`（按收发两倍计） | 删掉过时的空闲等待环境变量；按实测通信域数用 `HCCL_BUFFSIZE` 与 `--gpu-memory-utilization` 留足余量 |
| `MODEL` 能给不同路径起别名 / `CONFIG_FILE` 会合并命令行参数？ | 均不成立。握手实际比对的是 `model_config.model` 精确路径字符串而非 `MODEL`；`CONFIG_FILE` 读到非空 JSON 对象会**整份替换**命令行配置（不逐键合并），读失败或为 `null` 才回退命令行 | 供需两端保持完全一致的模型路径挂载点；使用配置文件时把全部所需字段写全 |
| 服务启动成功 = P2P 加载成功？ | 错。网络拉取失败后会自动回退读盘并把服务拉起来；且供方监听启动失败不影响供方自身推理 | 必须核对 `Netloader P2P load time` 与回退告警日志，并用 **temperature=0**（贪心采样）比对供需两端输出一致性 |

官方已测模型包括 `Deepseek-V4-Flash-w8a8-mtp`。传输前的量化处理兼容 `quant_method` 与 `_quant_method` 两种属性名。回退读盘时只在包装器提供 `cleanup()` 时清理编译钩子。遇到 EPLB 导致的主动回退，先核对部署条件，再查网络。

## 对照源码

### 怎么开

用 `--load-format netloader` 显式选中加载器（默认加载格式仍为 `"auto"`），参数通过 JSON 字符串传入 `--model-loader-extra-config`（不属于 `additional_config`）。`--port` 是对外推理服务端口，`LISTEN_PORT` 才是权重监听基础端口。

下面以 `v0.34.0` 主基线的单卡 `Qwen3-8B` 展示供需两端的标准配置形式（假定两进程各占一张独立 NPU 且挂载相同路径 `/models/Qwen3-8B`，未开启草稿模型；`<供方IP>` 替换为供方实际地址，不含已废弃的 `VLLM_SLEEP_WHEN_IDLE=1`）：

```bash
# 供方（初始权重源）：物理卡 0；不配 SOURCE，先从磁盘加载并在 19000 端口监听
ASCEND_RT_VISIBLE_DEVICES=0 \
vllm serve /models/Qwen3-8B --tensor-parallel-size 1 --enforce-eager \
  --port 8000 --load-format netloader \
  --model-loader-extra-config '{"LISTEN_PORT":19000}'

# 接收方（扩容新实例）：物理卡 1（进程全局 rank 仍为 0）；向供方拉取后在 20000 端口继续监听
ASCEND_RT_VISIBLE_DEVICES=1 \
vllm serve /models/Qwen3-8B --tensor-parallel-size 1 --enforce-eager \
  --port 8001 --load-format netloader \
  --model-loader-extra-config '{"SOURCE":[{"device_id":0,"sources":["<供方IP>:19000"]}],"LISTEN_PORT":20000}'
```

| 配置字段 | 默认值与 `v0.34.0` 实际代码行为 |
| --- | --- |
| `SOURCE` | 默认无来源；数组元素含 `device_id`（对应 `torch.distributed.get_rank()`）与候选地址列表 `sources`，未匹配或为空则走默认读盘 |
| `MODEL` | 默认取模型路径并用于日志；握手与服务端实际比对 `model_config.model` 精确路径，不能靠它给不同路径起别名 |
| `LISTEN_PORT` | 未设时调 `find_free_port()` 随机选空闲端口（重试保证 `<= 55535` 给草稿留余量）；显式指定时主通道为 `LISTEN_PORT + rank`，草稿再加 `10000`，最终端口须落在 `1024..65535` |
| `INT8_CACHE` | 默认 `"no"`（推理布局直传）；`"hbm"` 存显存原始副本，`"dram"` 存主机内存副本；草稿供方非 `"no"` 时强制改写为 `"hbm"`，非法值回退 `"no"` 并转小写 |
| `INT8_CACHE_NAME` | 默认不过滤；列表元素按正则转义后做参数名子串匹配 |
| `OUTPUT_PREFIX` | 默认不写文件；主模型将 `IP:Port` 写入 `{OUTPUT_PREFIX}{rank}.txt`，不为草稿另写 |
| `CONFIG_FILE` | 默认不读文件；读到非空 JSON 对象时整份替换命令行配置（不逐键合并），读失败或为 `null` 时回退命令行额外配置 |

### 会报什么错

下表列出 `v0.34.0`（`4fdaeb39`）加载器构造、握手、清单校验与收发阶段的精确日志与源码定位：

| 日志或异常原文 | 文件与行号（`4fdaeb39`） | 触发条件与后续行为 |
| --- | --- | --- |
| `NetLoader requires --model-loader-extra-config to be a JSON object.` | `netloader.py:132–135` | 外层额外配置不是字典，构造阶段直接抛 `RuntimeError`，尚未进入回退 |
| `CONFIG_FILE not found` / `CONFIG_FILE is not a valid JSON file` | `netloader.py:143–145` | 配置文件缺失或 JSON 解码失败，打印错误后回退读取命令行配置 |
| `Did not get valid source info, use DefaultModelLoader` | `netloader.py:495` | 当前 rank 无有效来源；首个冷启动供方也会正常打印此告警并读盘 |
| `Received int8_cache ... does not consist with this server ...` / `Received data ... does not consist with this server ...` | `interaction/elastic.py:466, 487` | 缓存模式或 rank/路径/TP/PP 不一致，供方拒收，接收方续试下一候选地址 |
| `Processed-layout P2P send requires registered transfer items.` | `executor/elastic_load.py:249` | 推理布局直传发送前未登记张量清单，抛出 `RuntimeError` |
| `[netloader_p2p] abort recv before HCCL due to numel/manifest mismatch` | `executor/elastic_load.py:419–420` | 建 HCCL 前清单元素数（`v0.34.0` 含总数与键序）不匹配，中止接收返回失败 |
| `[netloader_p2p] recv failed ...` / `Netloader load failed, fallback to DefaultModelLoader` | `executor/elastic_load.py:451, 495`、`netloader.py:570` | 建组、传输或视图重整失败，回收失败模型显存后回退 `DefaultModelLoader` |
| `Failed to start Netloader server for rank: %s, details: %s` | `netloader.py:724` | 监听绑定或服务构造失败；本实例已加载权重继续提供推理，但不对外供权 |

接收成功时外层打印 `Netloader P2P load time: %s, device_id: %s, group: %s`（`load.py:90–95`），主模型匹配 `device_id` 却漏写 `"sources"` 键的访问位于 `try` 之外（`load.py:55`）会直接抛 `KeyError`。

### 源码位置与核验索引

- **官方指南、默认格式与空闲等待演进**：`v0.34.0` 官方指南的配置表、草稿端口上界及已测模型列表（`DeepSeek-V3.1-w8a8-mtp`、`Deepseek-V4-Flash-w8a8-mtp`、`DeepSeek-V4-Pro-w4a8`、`GLM-5.1-w4a8`、`GLM-5.1-w8a8`）见 [S1]；上游 vLLM 默认 `load_format="auto"` 见 [C10]；`VLLM_SLEEP_WHEN_IDLE` 由 PR #16226 引入 [S13]、由提交 `6f0dd938`（PR #28053）删除并改用 ZeroMQ 通知等待 [S14][C11]；CANN 9.0 `HCCL_BUFFSIZE` 默认 `200 MB`、收发双倍缓冲与域级覆盖规则见 [S12]。
- **核心加载、回退保留与端口逻辑**：`ModelNetLoaderElastic` 的配置解析、`_is_draft_model`、草稿强制 `hbm`、失败快照回收、显式/随机端口与 `+10000` 校验及供方监听启动见 `netloader.py` [C2][C3]；`revert_to_default` 与 `disk_fallback_loader_extra_config` 保留 `enable_multithread_load` / `num_threads` / `enable_weights_track` 三项键见 `netloader.py` 与 `utils.py` [C4][C5]；`elastic_load` 的来源筛选与耗时日志见 `load.py` [C6]。
- **握手清单与卡间传输执行**：`ElasticServer` 的 `int8_cache` 正则筛选、TCP 四项身份与缓存模式核对及 `JOIN_ACK` 携带 `transfer_shapes` 清单见 `interaction/elastic.py` [C7]；推理布局张量登记、元素数核对、非连续视图重整与未登记异常见 `executor/elastic_load.py` [C8]；`P2PLoad.load` 的 `ND/NZ` 临时转换、2 进程临时 HCCL 组收发、`barrier` 同步与清理见 `executor/elastic_load.py` [C9]。
- **推导与待核边界**：开篇 `120 GiB / 10 GiB/s / 20 实例` 扩容惊群算术与 `[2, 3]` INT8 + `[2]` FP16 合计 `10 B` 传输量为教学示意静态推导 [D]；待核：实机集群下不同规模模型（`Qwen3-8B` / `Qwen3-30B-A3B`）的 NetLoader 逐阶段实测耗时对比、供方在线推理并发时的带宽干扰幅度，以及多通信域叠加后的实际片上显存峰值尚缺真机基准数据 [I]。
