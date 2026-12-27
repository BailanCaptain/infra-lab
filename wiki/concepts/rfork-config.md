---
id: rfork-config
title: RFork 配置：四类端口、各项超时与可复制的启动示例
type: feature
summary: >-
  线上扩容新起实例想从邻居显存里直读权重，启动命令里到底要多写什么、漏写或写错又会酿成什么事故？本页讲清社区上游 main（d9945916，逐行核验归档快照 9228f19e）的十三项配置、四类独立端口与双槽分号公式、四条互不替代的时钟边界，以及可复制的启动与实测验收方法。
aliases:
  - RFork 配置
  - rfork_scheduler_url
  - rfork_seed_port_base
  - rfork_seed_advertise_host
  - rfork_request_timeout_sec
  - rfork_heartbeat_interval_sec
  - rfork_lease_release_max_attempts
  - rfork_seed_timeout_sec
  - rfork_model_identity_headers
  - rfork_seed_removal_supported
  - RFork 四类端口
  - RFork 十三项参数
  - model_loader_extra_config
  - YR_TE_HIXL_BASE_PORT
legacyAnchors:
  十一项设置管什么默认多少什么时候改: 十三项设置管什么默认多少什么时候改
  键名写错不报错只是悄悄当没填: 键名写错会打警告并按未填处理
  固定端口基数会撞: 固定端口基数怎样按主草分槽
  放到-glm-双机每台机器开多少端口固定端口会不会撞: 主模型和草稿会话怎样规划端口与租约
  常见误解: 配置端口与超时核对清单
  生产边界与防坑速查表: 配置端口与超时核对清单
chapters: []
order: 90
sources:
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L74-L241'
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L412-L492'
  - 'https://github.com/vllm-project/vllm-ascend/pull/12995'
  - 'https://github.com/vllm-project/vllm-ascend/pull/15439'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/config.py#L11-L192'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L641-L774'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L48-L87'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L588-L659'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/safety.py#L9-L21'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/planner_client.py#L362-L391'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/seed_server.py#L128-L373'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L227-L375'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L491-L694'
  - 'vllm-ascend@9228f19e:examples/rfork/rfork_planner.py#L40-L80'
  - 'vllm-ascend@9228f19e:examples/rfork/rfork_planner.py#L605-L647'
verified:
  - main
evidence: C
relations:
  - to: rfork
    kind: builds-on
    note: 先从总览看懂控制面、元数据面与数据面三条通道，再核对十三项参数与四类端口的归属
  - to: rfork-identity
    kind: builds-on
    note: model_url 与部署策略是匹配标识，必须先理解它们不等于对外服务名
  - to: rfork-lifecycle
    kind: builds-on
    note: 租约重试、心跳与源服务启动超时分别作用于不同生命周期阶段
  - to: ascend-config-system
    kind: builds-on
    note: RFork 参数走 --model-loader-extra-config 而非昇腾 --additional-config，两者入口隔离
  - to: ascend-model-onboarding
    kind: builds-on
    note: 模型本地路径与默认磁盘加载链路必须始终保持可用，以支撑首次冷启动与传输失败回退
  - to: cann-hccl
    kind: builds-on
    note: 多网卡环境下须将源实例宣告地址与 VLLM_HOST_IP / HIXL 数据面端口同底层通信网卡一并规划
  - to: sleep-mode
    kind: conflicts-with
    note: 配置中同时开启睡眠模式会触发可变权重绕过守卫，RFork 自动退回默认加载
contradicts: []
updated: '2026-12-03'
---

## 第二个实例要从第一个实例借权重，启动命令里多写什么

设想晚高峰前你刚上线了一套弹性扩容脚本：集群里已经有实例 A 在稳定吐字，你照着文档给新实例 B 加上 `--load-format rfork`，满心以为新副本几秒就能拉起来。结果一上线，要么进程当场报错退出，要么更糟——实例 A 和 B 都安安静静起起来了、健康检查全绿，等流量真压上来紧急扩 10 个副本时，所有人居然全回退去挤共享硬盘，把存储出口打满！

为什么会这样？因为 [RFork](rfork.md) 不像普通开关那样只管本机，它要把实例 B 的每张卡串进三套网络对话：找集群外的**协调器（Planner）**领租约、找邻居**源实例（Seed，即 A）**要张量地址清单、再经底层传输引擎从 A 的显存把权重字节直拷到 B 的显存。启动命令里其实只需要多写两样东西：

- **一个加载方式开关**：`--load-format rfork`，告诉 vLLM 启动时别急着读硬盘，先走 RFork 跨卡借权重流程。
- **一包 JSON 参数**：通过 `--model-loader-extra-config` 传入（也可以用同名大写环境变量兜底），写清楚「我是哪个模型、属于哪套部署策略、去哪里找协调器、自己当源实例时对外报什么 IP 和端口、多久报一次心跳、还租约失败重试几次」。

新手踩的第一个大坑就是**塞错了入口**：熟悉昇腾的同学习惯把参数往 `--additional-config` 里放（见[Ascend 配置系统](ascend-config-system.md)），可 RFork 只认 vLLM 通用的 `--model-loader-extra-config`。放错入口以后，RFork 拿到的是一份空设置——如果环境变量也没配，进程在建会话前就会因为缺必填项直接中止启动。同时，本地磁盘模型路径依然要满足标准[新模型上线](ascend-model-onboarding.md)的读取条件，因为全集群第一个实例冷启动、以及中途网络闪断回退时，都还要靠磁盘兜底。

先把一台源实例 A 和一台新实例 B 之间牵扯的**四类端口**和**四条时钟**看清，后面十几项配置各自管哪一摊，你一眼就能对上号：

```wiki-diagram
file: rfork-config-ports
```

1. **业务 API 端口**：外部业务发推理请求的入口；B 在权重加载完成、切入推理态之前不会开放它。
2. **协调器（Planner）端口**：独立部署在推理实例之外的撮合服务，负责登记谁能当源、给接收方发防误删租约、续期与回收。A 和 B 每一张卡的 Worker 会话都要连它。
3. **源实例元数据端口**：A 本机起的一个轻型 HTTP 服务。B 拿到租约后先连这里拉一张张量清单：A 的高速传输地址在哪、每个权重张量在显存什么地址、什么形状和格式。
4. **传输引擎数据通道**：真正跨卡搬几十 GiB 权重字节的高速通道，两端各有一套独立端口，和上面的 HTTP 端口完全分家。

本页严格对齐社区上游 `vllm-ascend` `main`（当前基线 `d9945916`，逐行核验归档快照 `9228f19e`）实现；各项行为均已对照源码核实，但仓库本身不含真实多机 NPU 实测日志，示例中的 IP、端口与模型路径在落地前务必替换成现场值（也可先在[推理工作台](#/tools)核对配置冲突，或按[RFork 排障](rfork-troubleshooting.md)定位启动异常）。

## 漏配三项必填与写错参数，各自会酿成什么事故

配置出问题最怕两件事：一种是「明明没配好却悄悄退回硬盘，线上扩容时以为走了快路径、实际把共享存储打爆」；另一种是「单机启动好好的，等别人来借才爆雷」。RFork 把配置错误按危害程度切成了两道防线——**核心身份与寻址项宁可早死不静默凑合，运行期借不到才安全回退读盘**。

具体说，只要漏掉**三项必填配置**（模型身份串 `model_url`、部署策略名 `model_deploy_strategy_name`、协调器地址 `rfork_scheduler_url`）里的任意一项，且没有配对应的三个环境变量（`MODEL_URL`、`MODEL_DEPLOY_STRATEGY_NAME`、`RFORK_SCHEDULER_URL`），新实例 B 就根本算不出合法身份，也不知道该去问谁借权重。早期如果静默退回磁盘，运维根本察觉不到 RFork 一直没生效；所以当前主线在建会话时直接抛出 `RForkConfigurationError` 中止启动，强迫部署方把三项必填补齐。

把所有配错的情形归类，真实后果正好分成四种：

| 真实后果 | 什么写法会触发 | 现场能看到什么现象 |
| --- | --- | --- |
| 进程直接起不来 | 加载器初始化时设置包非空且不是 JSON 对象（传 `None` 或不传则合法，走环境变量与默认值），或心跳、还租约、端口基数、身份头开关、撤回开关填了非法值；建会话时三项必填任一为空 | 立即抛出 `RForkConfigurationError` 中止启动，不会悄悄回退读盘 |
| 打一条警告，随后当没填处理 | 写了任何未识别的键名（包括拼写错字，或照抄早期文档里的旧短别名） | 打印 `RFork ignored unknown model_loader_extra_config keys` 警告，该键直接忽略 |
| 悄悄回退成默认值 | 两个超时项（源服务启动预算、单次请求超时）填了非法值 | 不报错，先查对应环境变量，没有就回退默认值 |
| 自己能正常起来，但当不上源或别人连不上它 | 监听地址填成本机不存在的 IP 导致绑定失败（包装为 `RForkSeedServerStartupError`）；或对外宣告地址填成了别的机器连不通的内网 IP | 绑定失败时本机打源服务启动失败警告但照常服务推理；宣告地址填错要等到新实例 B 来拉清单超时才暴露 |

所以「实例 A 顺利拉起来且能正常回答问题」，绝不证明 RFork 已经配通。上线前必须按后文的[验收方法](#怎样验收这套配置真的有用)核对分段日志。

## 四个「名字」各管各的

一条启动命令里，看起来像「模型名」或「标识」的字段有四个，新手最容易混用：

| 这一项 | 真正管什么 | A、B 两端要不要一样 |
| --- | --- | --- |
| 启动命令后面的模型路径 | 本卡从哪里建模型结构，以及借不到时退回磁盘从哪读权重 | 路径文字可以不同，但实际指向的模型配置与权重内容必须一致 |
| 模型身份串（`model_url`） | RFork 用来判断「是不是同一个模型」的纯文字标签 | 想互借就必须一字不差 |
| 部署策略名（`model_deploy_strategy_name`） | RFork 的部署方式隔离命名空间 | 同池必须一致；升级不兼容协议或换权重包要隔开旧池时，换一个新名字 |
| 对外服务名（`--served-model-name`） | 业务方调 OpenAI API 时写的 `model` 参数 | 完全不参与 RFork 身份匹配 |

`model_url` 字段名里带了「URL」三个字，很多人误以为 RFork 会联网去这个地址下载权重。其实它**压根不做任何下载**，只是一段写进身份哈希的标签文字；借不到源回退读盘时，照样读的是 `vllm serve` 后面的本地模型路径。三项必填里只要缺了它、策略名或协调器地址（且没配同名环境变量），建会话时就会直接抛 `RForkConfigurationError` 中止启动（完整匹配机制见[身份匹配](rfork-identity.md)）。

## 十三项设置：管什么、默认多少、什么时候改

按职责把全部 13 项客户端设置分成五组。具体怎么配错、会报什么错，上面已经归成四类，这里聚焦「它管什么、默认多少、什么现场情况需要改」：

| 设置 | 默认值 | 管什么 | 什么时候要改 |
| --- | --- | --- | --- |
| **身份与寻址（三项必填）** | | | |
| 模型身份串（`model_url`） | 空，必填 | 区分「是不是同一个模型」的纯文字标签 | 每个要互借的模型池定一个固定字符串，池内一致 |
| 部署策略名（`model_deploy_strategy_name`） | 空，必填 | 部署方式与升级隔离的命名空间 | 升级代码或换同形状权重需隔离旧池时换新名 |
| 协调器地址（`rfork_scheduler_url`） | 空，必填 | 借租约、续租、还租约、源登记与心跳的协调器 HTTP 地址 | 指向现场协调器的可达 IP 与端口 |
| **超时预算** | | | |
| 源服务启动预算（`rfork_seed_timeout_sec`） | `5` 秒 | 本机源元数据服务拉起并通过健康检查的总预算；**不是**租约有效期 | 节点负载高、本地服务启动偶发超时 |
| 单次请求超时（`rfork_request_timeout_sec`） | `10` 秒 | 每次找协调器或向源实例取清单的 HTTP 连接与等待回复超时 | 跨机网络抖动或协调器偶发响应偏慢 |
| **地址与端口** | | | |
| 监听地址（`rfork_seed_bind_host`） | `0.0.0.0` | 源元数据服务在本机哪块网卡上监听 | 安全策略要求只绑某一张业务或参数面网卡 |
| 对外宣告地址（`rfork_seed_advertise_host`） | 空（自动取本机 IP） | 报给协调器、让其他机器来连源元数据服务的 IP | 多网卡机器自动选出的 IP 别的节点连不通 |
| 端口基数（`rfork_seed_port_base`） | `0`（系统随机） | 正数时按 `基数 + 2 × 全局卡号 + 角色槽`（主 0、草稿 1）预选源端口 | 防火墙只放行固定端口段 |
| **心跳与还租约** | | | |
| 心跳间隔（`rfork_heartbeat_interval_sec`） | `30` 秒 | 当上源实例后，上一次心跳**结束后**再等多久发下一次 | 必须明显短于协调器判定源失联的时限 |
| 还租约快速重试次数（`rfork_lease_release_max_attempts`） | `3`（含首次） | 后台归还租约的快速尝试次数（超次遇暂态错转 ≥60 秒慢试） | 协调器偶发短暂抖动 |
| 还租约重试间隔（`rfork_lease_release_retry_interval_sec`） | `30` 秒 | 快速阶段两次可重试失败之间的等待秒数 | 同上 |
| **协调器协议扩展** | | | |
| 附带可读模型头（`rfork_model_identity_headers`） | `false` | 每次连协调器是否附带 ASCII 编码的 `MODEL_URL`、`DEPLOY_STRATEGY`、`IS_DRAFT` 请求头 | 现场协调器需要按明文元数据审计或观测 |
| 撤回接口支持开关（`rfork_seed_removal_supported`） | `false` | 关停或故障撤回时是否调用 `/remove_seed`（`false` 跳过、`true` 开启、`null` 自动探测） | 现场协调器已实现 `/remove_seed` 接口时开启 |

表里的**全局卡号（`global_rank`）**是每张 NPU 卡对应 Worker 进程在整个分布式组里的连续编号，从 `0` 开始跨机器顺着数。有两个容易忽略的细节：一是心跳间隔从上一次心跳请求**结束后**才开始计时，不是严格固定节拍的定时器，所以协调器看到的心跳周期总会略长于 `30` 秒（示例协调器默认 `60` 秒无心跳转入排空态 `draining`，设置时要留出网络往返余量）；二是对外宣告地址留空时，每次上报当场调用 `get_ip()`（优先取 `VLLM_HOST_IP`，否则按出网路由选网卡），多网卡服务器上务必显式配齐 `rfork_seed_advertise_host` 与 `VLLM_HOST_IP`。

**JSON 和环境变量怎么配合？记住三条优先级规则**：13 项设置里有 8 项配了同名大写环境变量，但解析宽严并不相同：

1. **七项宽松兜底项**（三项必填串、两个超时、监听地址、宣告地址）：JSON 里的有效值优先；JSON 没填、填空串或超时非法时，依次退查对应环境变量与默认值（三项必填若最终仍空，在未命中绕过守卫、进入建会话阶段时抛 `RForkConfigurationError` 中止）。
2. **一项严格布尔环境项**（`rfork_model_identity_headers`）：**只有 JSON 里压根没写这个键**时才去读 `RFORK_MODEL_IDENTITY_HEADERS`；一旦 JSON 里写了非布尔值，或环境变量显式设成空串/非法值，加载器初始化当场抛 `RForkConfigurationError`。
3. **五项纯 JSON 严格项**（端口基数、心跳间隔、两项还租约参数、撤回开关）：不读环境变量；JSON 缺席取默认值，显式写错类型或范围立刻抛 `RForkConfigurationError`。

## 键名写错会打警告并按未填处理

当前主线只识别这 13 个固定键名，**不再兼容早期旧版里的短别名**（例如 `request_timeout_sec`、`bind_host`、`advertise_host`）。一旦你拼错键名或沿用旧短名，加载器初始化会先打一条明确的 `WARNING` 列出不认识的键，然后把它当作没填处理：宽松项去查环境变量或默认值；要是三项必填的键名拼错了且没设环境变量，建会话时就会直接抛 `RForkConfigurationError` 中止。另外，端口基数必须是 `[0, 65535]` 内的严格 JSON 整数——写布尔值、小数或带引号的字符串都会立刻触发配置报错。

## 四类端口：谁监听、谁来连、由什么决定

线上放行防火墙策略时，最容易栽在「以为配了固定端口基数，RFork 就只用这一段端口」。把四类端口按「谁在本机监听（bind）、谁对外宣告（advertise）」彻底拆开：

- **业务 API 端口**：由 `vllm serve --port` 指定。
- **协调器端口**：由独立运行的协调器服务自己指定；推理实例只在 `rfork_scheduler_url` 里填写它的地址。
- **源实例元数据端口**：源实例 A 本机 HTTP 服务监听的端口。默认由操作系统随机分配；设了正数端口基数时，按双槽公式 $\text{port} = \text{base} + 2 \times \text{global\_rank} + \text{slot}$（主模型槽 `0`、投机解码草稿模型槽 `1`）算出**预选端口**。
- **传输引擎数据通道**：真正跨卡直读权重的通道，内部又分引擎控制面（远程过程调用 RPC 端口）和昇腾高速点对点数据面（HIXL）。初始化时传 `port=0` 由元戎传输引擎自选 RPC 端口再经 `get_rpc_port()` 读回（可用 `YR_TE_RPC_PORT_MIN` / `YR_TE_RPC_PORT_MAX` 框定范围）；HIXL 数据面默认起址由 `YR_TE_HIXL_BASE_PORT=22000` 控制。

**因此，`rfork_seed_port_base` 只管第三类端口，`rfork_seed_advertise_host` 也只改报给协调器的元数据 HTTP 地址**，对第四类传输引擎端点完全不起作用（引擎端点主机地址由 `VLLM_HOST_IP` / `get_ip()` 决定，多网卡环境须与 [CANN 与 HCCL](cann-hccl.md) 和 [CANN Runtime 与任务下发调优](ascend-runtime-and-tuning.md) 的通信网卡一并规划）。所以排错时遇到「清单能顺利拉下来、读第一个权重字节却失败」，别再折腾 HTTP 端口，直接查两端第四类传输端口和参数面网卡连通性！

看看双槽公式的实际算例——一旦算出的端口号大于 `65535`，或者绑定时撞上已被占用的端口（Linux `EADDRINUSE`），加载器不会报错退出，而是自动退回操作系统动态端口：

| 基数 `base` | 角色与槽位（以 `global_rank = 3` 为例） | 算式 | 实际结果与行为 |
| --- | --- | --- | --- |
| `35000` | 主模型（槽 `0`） | $35000 + 2 \times 3 + 0$ | `35006` |
| `35000` | 草稿模型（槽 `1`） | $35000 + 2 \times 3 + 1$ | `35007` |
| `65530` | 主模型（槽 `0`） | $65530 + 6 = 65536$ | 超出 `65535`：打印警告并退回系统随机端口 |

主模型和草稿模型分占相邻槽位后（取偶数基数如 `35000` 时偶数为 main、奇数为 draft，奇数基数同理），同一个 Worker 进程内再也不会互相抢端口。至于其他绑定错误（比如监听地址填了本机压根没有的 IP），子线程抛出的异常会被包装成 `RForkSeedServerStartupError` 并记录警告——该角色只是当不成源实例，模型本身照常交回服务推理。防火墙按固定端口段放行时，同机多实例仍须错开各自基数，并以实际绑定日志为准。

另外还有两条安全与可达性底线：**第一，本机健康检查通过只证明本机能连上自己**（源服务启动后本机轮询健康接口，监听 `0.0.0.0` 或 `::` 时自动改连本机回环地址），绝不证明远端机器能连上宣告地址或数据通道；**第二，内建源服务走的是明文 HTTP**，且 `seed_key` 会出现在日志、URL 查询参数与示例协调器的 `/debug/snapshot` 中，必须将整套控制面与日志留在受信内网边界内（现场要求加密须由外置代理或转发层承接）。

## 超时、重试间隔和租约有效期是三个量

排障时经常有人把这几项混统称为「RFork 超时」，其实它们对应完全不同的计时器，调大一个丝毫帮不了另一个：

- **单次请求超时（`rfork_request_timeout_sec`，默认 `10` 秒）**：传给底层 HTTP 客户端，分别限制单次请求的建连等待和读取空闲等待，不是整次权重加载的总截止时间。
- **还租约的快速次数与间隔（默认 `3` 次、`30` 秒）**：管 B 读完权重后后台归还租约的节奏——第 1 次立刻发出，后 2 次各隔 `30` 秒；超过 `3` 次后若仍是暂态网络/服务端错，自动降频成至少间隔 `60` 秒的慢速重试。
- **租约有效期（TTL）**：完全归集群外的协调器服务端管，从发出租约**或最近一次成功续租**开始倒计时。示例协调器默认返回 `LEASE_TTL_SEC=60`；客户端收到有限正数有效期后，自动按 $\text{clamp}(\text{TTL}/3,\ 0.1,\ 30.0)$ 秒（把 $\text{TTL}/3$ 截断在 `0.1` 到 `30.0` 秒之间，例如 `60` 秒有效期即每 `20` 秒一次）后台调用 `/renew_seed_lease` 续租。

拿一个简化示意看清快速阶段的跨度：假设前 `3` 次归还调用每次**整趟恰好耗满 `10` 秒**，再叠两段 `30` 秒间隔（这只是快速阶段示意，第 `4` 次起遇暂态错会转 $\ge 60$ 秒慢试）：

$$\text{快速阶段示意耗时} = 3 \times 10\text{ 秒（三次调用）} + 2 \times 30\text{ 秒（两段间隔）} = 30 + 60 = 90\text{ 秒}$$

源服务启动预算（`rfork_seed_timeout_sec`，默认 `5` 秒）同样不是硬截止：它按单调时钟算出健康检查截止时刻，用剩余预算约束排队与轮询，失败后的清理另算等待预算。评估协调器租约有效期够不够长时，需要涵盖**借到租约后的拉清单、分批直读与归还往返**（当前主线已将耗时的本地显存登记提前到借租约之前）。如果对接的是**不返回 `LEASE_TTL_SEC` 的旧式协调器**，客户端只会做到「不拉起续租线程」；服务端是否自动超时回收取决于该协调器自身实现（若服务端仍按固定窗口强行收回名额，大权重慢读到一半就可能引发多读者争抢带宽，详见[租约与生命周期](rfork-lifecycle.md)）。

## 设置写对了还不够：依赖和限制要实际核对

把 13 项配置写得一字不差，如果底层环境踩中以下四条红线，RFork 依然会报错或自动绕过：

- **元戎传输库接口契约**：底层传输引擎导入自 `yr.datasystem`；原生引擎初始化必须具备 `get_rpc_port`，当待登记显存区间非空时还必须具备 `MemoryRegistration` 与 `batch_register_memory_ex`（早期旧文档曾写作 `openyuanrong-transfer-engine`，实际运行始终以 `yr.datasystem` 导出接口为准，分层职责见 [RFork 总览](rfork.md)；切勿盲目升级同名包，务必在实际运行 Worker 的 Python 环境跑下文「怎么开」的只读检查脚本再上机实测）。
- **权重必须全落在 NPU 上**：除经 `local_weights.py` 完成本地加载的 Engram 宿主侧表外，所有已物化参数和缓冲区必须在 NPU 上；未豁免的混合 CPU/NPU 状态会被拒绝并回退默认加载。
- **可变权重特性触发直接绕过**：建会话前会检查 `mutable_weights_bypass_reason`——只要开启了[睡眠模式](sleep-mode.md)（`enable_sleep_mode`）、在线权重热更新（`weight_transfer_config`）或动态专家负载均衡（[EPLB](eplb.md)，`parallel_config.enable_eplb`），加载器直接打印警告改走默认加载且不当源实例（早期按 `AscendConfig` 附加字段 `dynamic_eplb` 单独绕过的旧分支已移除）。
- **磁盘加载路径永远不能撤**：第一个冷启动实例以及任何可恢复异常的回退，都必须回落到磁盘读取。

## 怎样验收这套配置真的有用

要在同一套集群上验证 RFork 真的提速且精度无损，不要只跑一条短请求就宣布上线。在完全相同的模型、提示词与采样参数下，分组实测五种场景：**默认磁盘加载基线、首实例冷启动、第二实例成功借源、无源未命中、人为断网中途回退**。每种场景逐段记录耗时：初始化、布局后处理、显存登记、申请租约、拉清单、权重直读、归还租约、发布新源、服务就绪。

对照总览页的[四种「成功」](rfork.md#成功至少有四种不能压成一个开关)，打开 `DEBUG` 日志按全局卡号核实每个会话最终打印的 `source=transfer|local|fallback|shared_target` 汇总与分段耗时（日志关键词见文末「开销和什么时候别开」）。同时检查三项线上指标：输出或 logits 是否落在模型容差内；被借权的源实例 A 正在服务的在线推理延迟有无抖动；并发拉起多副本时尾延迟有多长。

## 主模型和草稿会话怎样规划端口与租约

多机大集群开启投机解码（主模型加草稿模型）时，最容易算错端口总数和租约时长。下面以常见的**双机 16 卡（单机 8 卡、每卡含主模型与草稿模型两套独立会话）**为例推演通用规划算法（历史双机 16 卡 GLM-5.3-Flash 的具体读取明细与草稿词表保活开销已归档至[分册六：双机 16 卡 RFork 推演](glm-5-3-flash-ascend-runtime.md#双机-16-卡-rfork-同构扩容推演与两本账)）：

### 每台机器上 RFork 新开多少个端口

单机 8 张 NPU 卡对应 8 个独立 Worker 进程，每个 Worker 内主模型与草稿模型各持一套独立 RFork 会话。若 16 套会话均独立初始化传输引擎 RPC 端口、且最终全部发布本地源 HTTP 服务，单机新增的控制与元数据端口总数为：

$$\text{单机 RFork 会话} = 8\text{ 个 Worker} \times 2\text{（主模型、草稿模型）} = 16\text{ 套}, \qquad \text{源 HTTP + 引擎 RPC} = 16 + 16 = 32\text{ 个}$$

底层 HIXL 数据面端口（默认起址 `YR_TE_HIXL_BASE_PORT=22000`）另计；此外主节点另有 1 个业务 API 端口，纯引擎无头节点不开 API；协调器独立部署在实例之外，由全部 32 套会话共同连接。防火墙按固定端口段放行时，必须把源 HTTP 端口段（`rfork_seed_port_base`）、传输引擎 RPC 端口段（`YR_TE_RPC_PORT_MIN` / `YR_TE_RPC_PORT_MAX`）与 HIXL 数据面端口段分开规划。

### 固定端口基数怎样按主草分槽

两台机器的全局卡号连续编号：节点 0 为 `0–7`，节点 1 为 `8–15`。按双槽公式 `base + 2 × global_rank + slot`（主模型槽 `0`、草稿槽 `1`），若设偶数基数 `35000`，节点 0 预选 `35000–35015`（偶数归主模型、奇数归草稿），节点 1 预选 `35016–35031`，**同一 Worker 内主模型和草稿永不撞号**。若某个预选端口被宿主机其他进程占用（`EADDRINUSE`），源服务会自动退回操作系统动态端口，不会拖垮实例启动。

### 默认 60 秒的租约够不够

评估租约是否够用，要分清协调器**是否支持续租**：

- **对接无续租的旧式固定 60 秒协调器**（不返回 `LEASE_TTL_SEC`）：以单卡主模型需直读约 `20 GiB` 权重为例，光纯读取就要求平均有效带宽不低于 $20\text{ GiB} \div 60\text{ s} \approx 0.33\text{ GiB/s}$，还必须扣除拉清单与归还租约的网络往返余量；一旦超期回收，归还租约时会收到 `404`。
- **对接支持续租的协调器**（如仓库示例协调器默认返回 `LEASE_TTL_SEC=60` 并提供 `/renew_seed_lease`）：客户端会在传输期内按每 `20` 秒节拍自动发起续租（$\text{clamp}(60/3, 0.1, 30.0)$），在网络与协调器正常响应、单次续租未阻塞超过剩余 TTL 的前提下可避免大权重慢读半路丢租（若续租持续失败或卡死超过剩余 TTL，租约仍可能过期）。注意主模型和草稿各自持独立租约，不能把两者的读取字节混算在同一张租约名下。

## 配置、端口与超时核对清单

上线前或排查配不通、连不上与误判成功时，先按此表逐项核对（也可结合[推理工作台](#/tools)与[RFork 排障](rfork-troubleshooting.md)辅助交叉排查）：

| 常见现象或误解 | 底层真实机制与风险 | 推荐处理策略 |
| --- | --- | --- |
| 以为「服务正常启动了，RFork 就配好了」 | 未知键名只打警告按未填处理，对外宣告地址填错要到借用方拉清单超时才暴露 | 查 `DEBUG` 日志中各卡是否打出 `source=transfer` 与 `RFork weight transfer completed` |
| 把参数塞进 `--additional-config` 或漏配三项必填 | RFork 只读 `--model-loader-extra-config` 与对应环境变量；缺三项必填或严格项非法直接抛 `RForkConfigurationError` 中止启动 | 确认入口为 `--model-loader-extra-config`，核齐 `model_url`、`model_deploy_strategy_name`、`rfork_scheduler_url` |
| 以为「设了 `rfork_seed_port_base` 就锁死了全部端口」 | 该参数只管源元数据 HTTP 双槽预选端口（遇 `EADDRINUSE` 还会退动态端口），不管传输引擎 RPC 与 HIXL 数据面端口 | 分开规划并放行源 HTTP、`YR_TE_RPC_PORT_MIN/MAX` 与 `YR_TE_HIXL_BASE_PORT`（默认 `22000`） |
| 以为「本机健康检查过了，别的机器就能借」 | 本机健康检查连的是实际绑定地址（`0.0.0.0` 时连回环地址），验不出远端能否连上宣告地址或数据通道 | 多网卡服务器显式配齐 `rfork_seed_advertise_host` 与 `VLLM_HOST_IP`，并从对端实测跨机连通性 |
| 以为「调大单次请求超时就能延长租约」 | `rfork_request_timeout_sec` 只管单次 HTTP 建连与读等待；租约有效期归协调器服务端管，心跳也只保活不续租 | 确认协调器返回 `LEASE_TTL_SEC` 并开启 `/renew_seed_lease` 自动续租，或调大服务端租约窗口 |
| 以为「填了 `https://` 就能让源服务自动加密」 | 内建源元数据服务是纯明文 HTTP，且 `seed_key` 会出现在日志与查询参数中 | 把控制面与日志留在受信内网，或在外置代理与转发层统一终结传输层加密（TLS） |
| 以为「归还租约收到 `400` 说明租约过期了」 | 示例协调器里 `400` 是请求头缺失或格式非法；过期被清理的租约归还时返回 `404` | 收到 `400` 核对协议头兼容性；收到 `404` 核对传输耗时是否超过租约有效期及续租是否生效 |

## 对照源码

### 怎么开

启动参数传入 `--load-format rfork`，客户端参数写入 `--model-loader-extra-config`（不走 `--additional-config`）；协调器自身的租约 TTL、心跳摘除时限与每源名额归协调器服务管理，客户端配置无法覆盖。

前文「四个名字」对应的实际入口与字段：

| 上文叫法 | 对应参数 / 字段 |
| --- | --- |
| 启动命令后的模型路径 | `vllm serve` 后的位置参数（借不到回退默认加载时仍按此路径读盘） |
| 模型身份串 | `model_url`（仅作身份字符串，不做下载） |
| 部署策略名 | `model_deploy_strategy_name` |
| 对外服务名 | `--served-model-name`（不参与 RFork 身份匹配） |

全部 `13` 项已知键（`KNOWN_EXTRA_CONFIG_KEYS`，默认值与三类解析规则见 `RForkConfig`；已不再支持旧短别名，未知键打印告警）：

| JSON 字段 | 默认值 | 有效输入与环境回退规则 |
| --- | --- | --- |
| `model_url` | `""` | 必填非空字符串；空或未填时回退 `MODEL_URL` |
| `model_deploy_strategy_name` | `""` | 必填非空字符串；空或未填时回退 `MODEL_DEPLOY_STRATEGY_NAME` |
| `rfork_scheduler_url` | `""` | 必填非空字符串；空或未填时回退 `RFORK_SCHEDULER_URL` |
| `rfork_seed_timeout_sec` | `5.0` | 有限正数（接受数字串）；无效或未填时回退 `RFORK_SEED_TIMEOUT_SEC` |
| `rfork_request_timeout_sec` | `10.0` | 有限正数（接受数字串）；无效或未填时回退 `RFORK_REQUEST_TIMEOUT_SEC` |
| `rfork_seed_bind_host` | `"0.0.0.0"` | 空或未填时回退 `RFORK_SEED_BIND_HOST` |
| `rfork_seed_advertise_host` | `None`（上报时调 `get_ip()`，优先 `VLLM_HOST_IP`） | 空或未填时回退 `RFORK_SEED_ADVERTISE_HOST` |
| `rfork_seed_port_base` | `0` | 严格 JSON 整数 `[0, 65535]`（排除布尔与字符串）；无环境回退 |
| `rfork_heartbeat_interval_sec` | `30.0` | 严格有限正 JSON 数值；无环境回退 |
| `rfork_lease_release_max_attempts` | `3` | 严格正 JSON 整数（快速重试总调用次数）；无环境回退 |
| `rfork_lease_release_retry_interval_sec` | `30.0` | 严格有限正 JSON 数值；无环境回退 |
| `rfork_model_identity_headers` | `false` | 严格 JSON 布尔；**仅 JSON 键缺席时**读 `RFORK_MODEL_IDENTITY_HEADERS`（仅认 `0`/`1`/`true`/`false`，显式空串报错）；开启后要求 `model_url` 与策略名为 ASCII |
| `rfork_seed_removal_supported` | `false` | `false`（跳过 `/remove_seed`）/ `true`（确认支持）/ `null`（自动探测）；无环境回退 |

先在具备运行环境的节点启动仓库自带的**示例协调器**（仅作协议演示，不提供生产级持久化或多副本状态同步）：

```bash
python examples/rfork/rfork_planner.py --host 0.0.0.0 --port 1223 --lease-ttl-sec 60
```

示例协调器另提供 `--heartbeat-ttl-sec`、`--default-resource-points` 与 `--alloc-policy`（仅接受 `fifo` 和 `lru`，未传时依次回退 `RFORK_MOCK_ALLOC_POLICY` 与 `fifo`），默认值全部读取同名 `RFORK_MOCK_*` 环境变量，与客户端 `RForkConfig` 相互独立。

随后在各推理节点填写本机可被远端访问的 `rfork_seed_advertise_host` 启动实例（下例采用默认动态源端口，避免把同机拓扑假设写死在最小命令里）：

```bash
export RFORK_CONFIG='{
  "model_url": "qwen3-8b-revision-A",
  "model_deploy_strategy_name": "rfork-prod-tp1",
  "rfork_scheduler_url": "http://10.0.0.10:1223",
  "rfork_seed_advertise_host": "10.0.0.21",
  "rfork_seed_port_base": 0,
  "rfork_request_timeout_sec": 10.0,
  "rfork_heartbeat_interval_sec": 30.0,
  "rfork_lease_release_max_attempts": 3,
  "rfork_lease_release_retry_interval_sec": 30.0
}'
vllm serve /models/Qwen3-8B \
  --tensor-parallel-size 1 \
  --served-model-name qwen3 \
  --port 8000 \
  --load-format rfork \
  --model-loader-extra-config "$RFORK_CONFIG"
```

示例里的 `10.0.0.*`、模型路径与策略标签仅作占位示意；第二个实例保持相同的 `model_url` 与 `model_deploy_strategy_name`，替换为自己的宣告 IP 和业务端口即可 [A]。

启动前在实际运行 Worker 进程的 Python 环境里执行以下只读 API 检查脚本（不实例化引擎、不登记设备显存）：

```python
from importlib.metadata import PackageNotFoundError, version
import yr.datasystem as ds

print("module:", ds.__file__)
for package in ("openyuanrong-transfer-engine", "openyuanrong-datasystem"):
    try:
        print(package, version(package))
    except PackageNotFoundError:
        print(package, "distribution metadata not found")

required = ("initialize", "get_rpc_port", "batch_register_memory_ex",
            "batch_unregister_memory", "batch_transfer_sync_read", "finalize")
engine_class = getattr(ds, "TransferEngine", None)
missing = [name for name in required
           if not callable(getattr(engine_class, name, None))]
if not callable(getattr(ds, "MemoryRegistration", None)):
    missing.append("MemoryRegistration")
if not hasattr(getattr(ds, "ErrorCode", None), "kNotReady"):
    missing.append("ErrorCode.kNotReady")
print("missing required API:", missing)
print("optional kNotFound:",
      hasattr(getattr(ds, "ErrorCode", None), "kNotFound"))
```

检查通过只说明接口名称可见，仍需在设备上核实 `MemoryRegistration` 四参数语义、部分失败注销结果及 `finalize` 对活动传输的行为；`ErrorCode.kNotFound` 在当前主线属可选探测，缺失时不走对应「已不存在」确认支路，切勿擅自补猜错误码。

### 会报什么错

- **三项必填缺失**：未命中绕过守卫后，若 `rfork_scheduler_url`、`model_url` 或 `model_deploy_strategy_name` 仍为空，`RForkSession.__init__` 直接抛 `RForkConfigurationError` 中止启动，不静默回退。
- **未知键名与旧短别名**：加载器 `__init__` 调用 `unknown_extra_config_keys` 打印 `WARNING` `RFork ignored unknown model_loader_extra_config keys: ...; check the spelling.`，随后将该键按未填处理。
- **严格项类型或范围非法**：非 `None` 且非字典的设置包，或端口基数、心跳间隔、两项还租约参数、`rfork_model_identity_headers`（含开启后非 ASCII 标识与键缺席时非法环境变量）、`rfork_seed_removal_supported` 任一非法，均在加载器 `__init__` 抛 `RForkConfigurationError` 中止启动。
- **两个超时非法**：`rfork_seed_timeout_sec` 与 `rfork_request_timeout_sec` 接受整数、浮点数及可转浮点数的字符串；非法值不抛错，依次回退环境变量与默认值。
- **源端口绑定异常**：双槽预选超 `65535` 或遇 `EADDRINUSE` 自动退回系统动态端口；其他子线程绑定错包装为 `RForkSeedServerStartupError` 交会话记告警，该角色不当源、模型照常交回。
- **混合设备与传输端点不通**：未豁免的非 NPU 参数/缓冲区会被拒绝并回退默认加载；清单取得到但读字节失败时，须单独核查基于 `VLLM_HOST_IP` / `get_ip()` + `get_rpc_port()` 的传输引擎端点及 `YR_TE_HIXL_BASE_PORT`。

### 开销和什么时候别开

- 命中 `safety.py:mutable_weights_bypass_reason`（`enable_sleep_mode`、`weight_transfer_config` 或 `parallel_config.enable_eplb`）时整套绕过 RFork 且不当源，调整重试次数不会改变此边界。
- `3 × 10 + 2 × 30 = 90` 秒为三次调用均恰耗满 `10` 秒的快速阶段示意，超 `3` 次遇暂态错转入 $\ge 60$ 秒慢试；示例协调器租约从发出或最近成功 `/renew_seed_lease` 起算 `leased_at`，心跳不刷新租约计时 [D]。
- 开启 `DEBUG` 日志后核对四条分段指标：`RFork transfer stages`（含 `registration` / `metadata` / `read`）、`RFork weight transfer completed`（TP0 打 `INFO`，其余 `DEBUG`）、`model layout processing took` 与 `RFork lease release outcome`（含 `held_elapsed`）；单条短请求正常不能替代全模型/量化验收 [I]。

### 源码位置

下表逐行锚点归档核验于社区上游 `vllm-ascend@9228f19e`（当前 `main` 基线为 `d9945916`），路径均相对 `vllm_ascend/model_loader/rfork/`（除非另注）：

| 位置 | 对应职责 |
| --- | --- |
| `config.py#L11-L192` | `RForkConfig` 默认值、`13` 项已知键、三类环境/严格解析与 `RForkConfigurationError` |
| `rfork_loader.py#L641-L774` | 加载器 `__init__` 解析配置、未知键告警与绕过守卫入口 |
| `safety.py#L9-L21` | `mutable_weights_bypass_reason` 统一拦截睡眠模式、在线权重传输与 `enable_eplb` |
| `session.py#L48-L87`、`#L588-L659` | 双槽端口预选、三项必填校验、源服务启动、首次上报与心跳循环 |
| `planner_client.py#L362-L391` | 宣告地址留空时当场取 `get_ip()`（优先 `VLLM_HOST_IP`）与上报逻辑 |
| `seed_server.py#L128-L373` | 端口绑定（`EADDRINUSE` 退动态，其余包装 `RForkSeedServerStartupError`）、本地回环健康检查与单调时钟预算 |
| `transfer_backend.py#L227-L375`、`#L491-L694` | 元戎引擎导入、`get_rpc_port()` 与 `kNotFound` 探测、混合设备检查、非空范围 Ex 登记与收尾 |
| `examples/rfork/rfork_planner.py#L40-L80`、`#L605-L647` | 示例协调器默认值、`RFORK_MOCK_*` 环境变量与命令行参数（`fifo` / `lru`） |

**来源与结论对应：**

- 上游官方配置与环境回退指南、FAQ（Engram、可读身份头、HTTP 安全、旧协调器兼容、TransferEngine 端口）及演进 PR `#12995`、`#15439` [S1][S2][S3][S4]。
- `13` 项客户端配置、三类解析规则、未知键告警与可变权重统一绕过守卫 [C5][C6][C9]。
- 双槽端口预选、三项必填校验、本地源服务绑定/健康检查、宣告地址回退与心跳机制 [C7][C8][C10][C11]。
- 元戎传输引擎 API 契约、混合设备检查、显存登记与示例协调器 CLI/环境变量 [C12][C13][C14][C15]。

**待核：**

1. 生产环境协调器的租约有效期、心跳摘除时限、每源名额、是否返回 `LEASE_TTL_SEC` 与是否支持 `/remove_seed`：仓库仅含示例协调器。
2. 现场多机集群下 `YR_TE_RPC_PORT_MIN/MAX` 与 `YR_TE_HIXL_BASE_PORT`（默认 `22000`）的实际防火墙放行配置与同配置端到端耗时实测日志。
