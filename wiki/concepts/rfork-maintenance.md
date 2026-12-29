---
id: rfork-maintenance
title: RFork 版本维护：从 v0.34.0 到 main 的变化、补丁归档与升级隔离
type: feature
summary: >-
  RFork 以社区上游 main（d9945916）为准，保留逐行核验的归档快照 9228f19e。对照 v0.34.0，找出 MLA 权重布局的变化，理解升级时为何要改部署策略名、分开源实例池，以及哪些风险必须上机验证。
aliases:
  - RFork 版本
  - RFork patch7
  - RFork patch1-6
  - RFork 补丁维护
  - RFork 代码位置
  - '3284850'
  - 2db39b6
  - 7b1a690
  - RFork 升级隔离
  - RFork 策略名隔离
  - RFork 历史补丁
legacyAnchors:
  同事又发来一份补丁现在跑的到底是哪版代码: 升级或接手代码前先看清当前跑的是哪一版
  七份补丁不是一条链: 历史七份补丁为何曾经分叉它们现在在哪里
  每份补丁管什么读的时候边界在哪: 读历史补丁时每份材料能证明什么不能证明什么
  代码放在哪一份快照用来读一份完整仓库用来改: 现行上游源码与已退役的历史补丁归档
  新补丁来了回看哪些页上线时怎样和旧版隔开: 改动落地与升级上线怎样隔离旧源实例池
  哪些已经核过哪些要到现场: 静态门禁能证明什么哪些必须上真机现场验证
  常见误解: 版本升级分池隔离与实机验收核对
  生产边界与防坑速查表: 版本升级分池隔离与实机验收核对
chapters: []
order: 110
sources:
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L381-L396'
  - 'https://github.com/vllm-project/vllm-ascend/pull/12995'
  - 'https://github.com/vllm-project/vllm-ascend/pull/16734'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L85-L404'
  - >-
    vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L729-L957
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L289-L478'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L588-L659'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/weight_state.py#L310-L320'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/safety.py#L9-L21'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/local_weights.py#L61-L97'
  - 'vllm-ascend@d9945916:vllm_ascend/model_loader/rfork/rfork_loader.py#L604-L619'
verified:
  - main
evidence: C
relations:
  - to: rfork
    kind: builds-on
    note: 本章全部机制已对齐社区上游 main（d9945916，既有逐行核验归档快照 9228f19e），升级维护时须保持整章与代码同步演进
  - to: rfork-identity
    kind: builds-on
    note: 兼容性指纹不含 RFork 代码提交号，升级时须在配置侧更换 model_deploy_strategy_name 隔离旧源实例池
  - to: rfork-layout
    kind: builds-on
    note: 维护涉及权重采集、布局或量化方法的改动时，须回看布局页核对张量枚举与运行期缓冲区排除规则
  - to: rfork-config
    kind: builds-on
    note: 升级核对涉及 13 项配置键、双槽端口与协调器协议开关变动时，须同步回归配置页
  - to: rfork-troubleshooting
    kind: builds-on
    note: 排错前先确认实际运行的版本提交，切勿拿新版保护去倒推旧版事故日志
  - to: npu-worker-lifecycle
    kind: builds-on
    note: 升级验证须覆盖加载器交回模型后的完整 Worker 启动、回退安全门与资源清理闭环
  - to: netloader-guide
    kind: alternative-to
    note: 同为昇腾跨节点权重快载方案，RFork 侧重已就绪实例显存点对点直读，NetLoader 侧重网络广播分发
contradicts: []
updated: '2026-12-03'
---

## 升级或接手代码前，先看清当前跑的是哪一版

接手 RFork 集群，先查源实例和接收实例各自运行的提交号。两端即使算出相同的 `seed_key`，也可能采用不同的权重布局处理逻辑。复盘故障时，先把日志对应到当时的代码，再判断哪一步出了问题。

现役双版本窗口是 `releases/v0.34.0` 和 `main`。两版在昇腾上都使用 Model Runner V2。沿着 [RFork 加载流程](rfork.md) 看，升级时最值得核对的是登记显存前的权重布局。

1. **`v0.34.0`（`4fdaeb39`）** 的 `rfork/` 有 14 个文件。`local_weights.py` 负责在本机加载 Engram 宿主表，`safety.py` 在启用休眠、在线换权重或动态专家负载均衡时绕过 RFork。加载器会恢复 DeepSeek MTP 和 DSpark 草稿权重的归属，通过共享的 `weight_state.py` 枚举张量，再预登记显存、申请租约。
2. **`main`（`d9945916`）** 在 `rfork_loader.py#L604-L619` 增加了 MLA 投影权重检查。`W_UV` 或 `W_UK_T` 若是存储有间隙的视图，加载器会先把它整理成连续存储，避免按字节直读时把间隙当成权重。已满足无重叠稠密条件的视图可以原样保留。

两版都用 `RForkSession` 管理会话。协调器返回 `LEASE_TTL_SEC` 时才启动续租。若启用 `rfork_seed_removal_supported`，撤销登记时收到 `409` 表示仍在排空，需等活跃租约结束。

记录提交号时，也请记下配套的 `vllm`、`torch_npu`、昇腾计算架构 `CANN` 和元戎数据系统 `yr.datasystem` 版本。下面的七份补丁来自早期独立分支，只在追溯历史工单时使用。

## 历史七份补丁为何曾经分叉，它们现在在哪里

如果在历史工单或老资料里翻到「补丁 1 到 7」，千万别以为把七份补丁按编号顺序一份份打上去就能还原出当年的代码。历史并没有走一条直线：

```wiki-diagram
file: rfork-patch-history
```

顺着上图看清当年的分叉：前 3 份补丁是两路共用的起点；**从补丁 3 往后，开发分成上下两条平行线**。上面一路依次打出了原来的补丁 4、5、6；下面一路则先经历了另外三次重构提交（主题同样围绕传输与会话重构、接口适配、回退释放混合专家 MoE 旧权重和清理编译钩子，但实现与覆盖面并不相同），补丁 7 是直接建在下面这一路之上的。

正因如此，补丁 7 里改到的两份隔离单测文件在补丁 6 的终点上压根不存在，张量布局文件的上下文也对不上——直接往补丁 6 上打补丁 7 一定会冲突报错（图中标着「直接打不上」的红虚线）。当年必须把上下两路终点之间的差值单独导出成一份**衔接差异**（跨 `18` 个文件、合计 `+3080 / -185` 行：主体是隔离单测与租约生命周期设计文档，落在 `rfork/` 六个核心模块上的改动为 `+130 / -169` 行，示例协调器为 `+1 / -2` 行），按「早期基线 → 补丁 1–6 → 衔接差异 → 补丁 7」重放，才能与历史独立工作版终点 `3284850b` 的代码树逐字节一致。

早期独立分支用 `compat.py` 补足当时缺少的硬件档案接口。`v0.34.0` 和 `main` 都直接使用上游的 `vllm_ascend.device.hardware_profile`。重放历史补丁时，原始补丁与衔接差异仍须分开核对。

## 读历史补丁时，每份材料能证明什么、不能证明什么

拿早期补丁原件追溯历史原因时，务必守住下面这张证据边界表，绝不能把旧补丁里的某段实现直接平移成现行结论：

| 历史归档材料 | 原件当年解决的问题 | 阅读时必须守住的边界 |
| --- | --- | --- |
| 补丁 1 | 布局传输、昇腾 NPU 流同步与基础回退处理 | 不能据此推断已涵盖后来新增的所有清理保护 |
| 补丁 2 | 保活已登记张量的持有者对象，防提前回收 | 现行上游还额外保活底层显存存储，须以 `main` 源码为准 |
| 补丁 3 | 解决投机解码草稿模型与主模型重复登记冲突 | 共享跳过与全部共享（`shared_target`）判定以现行源码为准 |
| 补丁 4–6 | 上方分支的传输/会话重构、接口适配与并发清理 | 走的是分叉上路，与补丁 7 基底不同，细节不能直接套用到现行代码 |
| 衔接差异 | 上下两路终点之间的租约、清理、张量安全与测试差集 | 属于独立导出的过渡材料，既不算补丁 4–6 也不算补丁 7 的内容 |
| 补丁 7 | 源服务 HTTP 端口按卡号固定；枚举跳过本机 `topk_indices_buffer` | 不负责固定传输引擎端口；跳过名单当时仅此一项，现行名单见 `weight_state.py` |

端口分配细则见[配置与部署](rfork-config.md#四类端口谁监听谁来连由什么决定)，运行期临时缓冲为何绝不跨卡搬运见[张量布局](rfork-layout.md#本机的工作区不从-a-搬)。至于「先预登记再借租约」（见[启动路径](rfork-startup.md)）、「先快后慢后台还租约」（见[租约与生命周期](rfork-lifecycle.md)）和「回退清理全局状态」等现行核心行为，全部直接对照社区上游最终源码即可。

## 现行上游源码与已退役的历史补丁归档

本知识库围绕 RFork 的代码核验以社区上游为唯一真相源，历史演进材料已明确分界：

- **社区上游 `vllm-project/vllm-ascend` 源码仓库**提供现役实现。专题以 `main@d9945916` 为准，对照 `releases/v0.34.0@4fdaeb39`。查阅既有行号时，留意表中标出的逐行核验归档快照 `9228f19e`。
- **已退役的历史补丁归档**：早期七份原始补丁、衔接差异与独立工作版归档曾在开源前完成逐字节重放核验并已退役移出公开仓库，仅保留上述演进记录供追溯，**不再作为现行实现基线**。

翻阅归档材料或示例文件时始终记住三条红线：仓库里带单元测试不等于已经在真实昇腾 NPU 上跑通；示例协调器只示范最小协议形态，不代表生产级高可用调度器；任何历史说明与目标环境源码冲突时，一律以目标环境实际运行的上游源码为准。

## 改动落地与升级上线：怎样隔离旧源实例池

只要 RFork 源码或配置发生改动，合入前至少按受影响的区域回看对应的专题页面，避免文档和代码脱节：

| 改动涉及的区域 | 至少回看哪些页面 |
| --- | --- |
| 配置键、端口与网络端点 | [配置与部署](rfork-config.md)、[报错排查](rfork-troubleshooting.md)、[总览架构图](rfork.md) |
| 身份配对、rank 与草稿判定 | [身份匹配](rfork-identity.md)、[报错排查](rfork-troubleshooting.md)中找不到源实例一节 |
| 权重采集、布局与量化后处理 | [张量布局](rfork-layout.md)、[传输与内存](rfork-transfer.md#传完了只说明这些读都成功返回了)、[输出一致性验收](rfork-config.md#怎样验收这套配置真的有用) |
| 显存登记、注销与收尾 | [传输与内存](rfork-transfer.md)、[租约与生命周期](rfork-lifecycle.md)、[报错排查](rfork-troubleshooting.md)中清理失败一节 |
| 会话、租约与协调器协议 | [启动路径](rfork-startup.md)、[租约与生命周期](rfork-lifecycle.md)、[配置与部署](rfork-config.md)、[报错排查](rfork-troubleshooting.md)中 400/404 一节 |
| 回退安全门与全局模型状态 | [启动路径](rfork-startup.md)、[传输与内存](rfork-transfer.md)、[报错排查](rfork-troubleshooting.md)中显存溢出（OOM）一节 |

把代码升到新的上游提交时，按顺序完成四件事：更新仓库钉点、对照 `v0.34.0` 核查 `main` 的行为变化、跑通本地图表与正文检查，并同步复核整个 RFork 专题（[总览](rfork.md)等全部 9 篇专题页、配套版本切片及全部 RFork 2D 图的源码符号钉点）。

```wiki-diagram
file: rfork-fig-upgrade-isolation
```

真正把新版本推向生产集群时，**最容易踩进一个隐蔽大坑：升级了 RFork 代码，`seed_key` 未必会变！** 原因是兼容性指纹里写进了部署策略名、协议版本和模型权重版本，**唯独没有把 RFork 自己的代码提交号算进去**（见[身份匹配](rfork-identity.md#部署指纹里写了什么)）。只要协议版本、模型配置和张量结构摘要恰好没变，新旧两版代码算出来的配对键就一模一样——新版实例刚一启动，就可能直接撞进旧版源实例池里跨版本互借。

在线上灰度或滚动升级时，最干脆可靠的隔离开关就是**更换 `model_deploy_strategy_name`（部署策略名）**：它同时进入兼容性指纹和 `seed_key`，只要把策略名从 `v1` 换成 `v2`，新旧两代实例就会天然分池、互不干扰。切流下线旧池时，务必先核对协调器候选池与活跃传输，等正在直读旧源实例的借用方排空并确认清理完毕后再停机——**绝不能拿「手动清空协调器注册记录」代替等待在读传输排空与底层显存清理确认**。滚动升级的完整闭环还须联动核对 [Worker 生命周期](npu-worker-lifecycle.md)的显存画像与计算图捕获；如果集群更适合网络广播分发而非点对点借用，可对照 [NetLoader 指南](netloader-guide.md)选型。

## 静态门禁能证明什么，哪些必须上真机现场验证

静态核验可以确认 `v0.34.0` 和 `main` 的源码位置、图中符号与页面链接，也能检查图表边界。早期七份补丁与衔接差异在归档前还做过逐字节重放。**要确认几十 GiB 的权重能在两台昇腾服务器之间安全传完，仍须用目标环境实测。**

本文档基于源码静态核验编写，尚未在真实昇腾 NPU、CANN 与元戎数据系统环境中执行设备级集成测试。上线复测前须先采集运行期软件栈与环境变量指纹（见 [CANN Runtime 与任务下发调优](ascend-runtime-and-tuning.md)），再到实机逐项核实五件事：① 显存扩展登记/注销契约与清理失败保活安全门；② 多词元预测（MTP）/ DSpark 草稿共享与权重归属恢复；③ Engram 宿主侧条件记忆表加载与回退释放；④ 与默认磁盘加载的输出结果及概率分布（logits）一致性；⑤ 并发扩容长尾耗时以及源实例被借权重期间的在线推理延迟变化。

其中「清理失败保护」在现场最容易被漏测：当 RFork 失败准备回退时，只要「服务已停且显存已注销」双门没同时通过，加载器必须直接报错中止，并**继续保活旧张量存储持有者、坚决阻止分配第二份模型**。现场验收不仅要看有没有抛错，还要确认保活引用未释放且第二份模型确实没有分配。

## 版本升级、分池隔离与实机验收核对

版本升级、补丁溯源或滚动重启前，先逐条核对以下六条生产红线：

| 常见现象或误解 | 底层真实机制与风险 | 推荐处理策略 |
| --- | --- | --- |
| 以为 RFork 仍停留在外部私有补丁分支 | 全专题已对齐社区上游 `vllm-ascend` `main`（当前基线 `d9945916`，逐行核验归档快照 `9228f19e`），早期七份补丁与衔接差异在核验完成后已于开源前退役移出仓库 | 排障与改代码一律以目标环境运行的社区上游源码为准，不照搬老补丁说明 |
| 以为升级了 RFork 代码，`seed_key` 就会自动变化 | 兼容性指纹含模型版本与策略名，但不含 RFork 代码提交号；协议和结构摘要未变时新旧版本仍会算出同一配对键 | 升级或灰度切换时显式更换 `model_deploy_strategy_name` 实现自然分池隔离 |
| 滚动重启时直接清空协调器注册记录就立刻停旧源实例 | 清空注册记录只挡住新借用方，挡不住已经拿到显存地址、正在跨卡直读的活跃读者，强停会导致读端崩溃或脏读 | 先切新策略名或走协调器 `draining` 排空，确认活跃读者传完并清理后再下线旧源 |
| 以为补丁合入且本地审计/单测全绿就能直接推生产 | 静态门禁只验源码行号、符号与文档格式，无法验证元戎传输库接口、NPU 显存注销和在线精度一致性 | 上线前必过真机五项验收（含清理失败保活安全门与输出一致性比对） |
| 把所有历史行为粗暴归因给「补丁 1–6 或补丁 7」 | 补丁 3 后历史分叉产生另外三次提交与衔接差异，合入社区后又历经多轮 PR 演进，单靠旧补丁编号会判错根因 | 查历史事故先回到当时实际运行的提交号，勿用新版保护倒推旧版日志 |
| 忽略后台归还五项回归边界，误把慢速重试改成提前放弃 | 暂态错（`RETRYABLE`）须在 3 次快试后降频 ≥60 秒慢试且保持延期；仅永久拒绝（`REJECTED`）或线程启动失败才停试并取消延期 | 改动会话或清理逻辑时，必测归还五项边界（`RELEASED`/`RETRYABLE`/`REJECTED`/线程启动失败/双门回退中止） |

## 对照源码

### 怎么开

- 本专题全部 RFork 页面遵循三级基线契约显式例外 A，统一锚定社区上游 `vllm-project/vllm-ascend` `main`（当前基线 `d9945916`，逐行核验归档快照 `9228f19e`，钉点登记于 `wiki/versions.json` 与 `wiki/seeds/vllm-ascend.yaml`，各页 `verified: [main]`），`v0.34.0` 与 `main` 的对照表存放于同名切片 `wiki/slices/<id>.yaml`；早期独立分支钉点与七份补丁归档已完成历史核验并于开源发布前退役。
- 常用静态核验命令：`pnpm wiki:audit` 核验上游提交、路径、行号与图 `pins` 符号；`pnpm wiki:lint` 与 `pnpm check:content` 核验正文格式、锚点、链接与写作标准；`pnpm wiki:diagrams --check` 与 `pnpm wiki:svg-geometry` 核验图表白名单与几何边界。
- 灰度或滚动升级时，可在 `--model-loader-extra-config`（或环境变量）中更换 `model_deploy_strategy_name` 实现新旧源实例池自然隔离。

### 会报什么错

历史归档验证记录（2026-09-21）：早期外部工作分支在 `7ddcfca9`（原补丁 1–6 终点）上直接试打补丁 7，因缺少两份隔离单测文件及 `tensor_layout.py` 上下文分叉而报错失败；单独导出 `7ddcfca9..09b8eeae` 衔接差异（`18` 个文件 `+3080/-185`，其中 `rfork/` 六个模块 `+130/-169`、示例协调器 `+1/-2`）后按序重放，还原结果与历史独立工作版终点 `3284850b` 的整棵代码树（`62d2fd34...`）逐字节一致。

### 开销和什么时候别开

- 兼容性指纹不包含 RFork 代码提交号，升级后切勿默认 `seed_key` 会自动变化；切换版本时务必先更换 `model_deploy_strategy_name`，并确认协调器候选池、旧源元数据与在读传输已排空，绝不以清空账本代替排空确认。
- 改动会话归还或清理回退逻辑时，回归测试须完整覆盖五项边界：归还 `RELEASED` 清租约并补办延期挂牌；`RETRYABLE` 跑完 `3` 次快速尝试后转 `>=60` 秒慢速重试；`REJECTED` 立即停止并取消延期挂牌；归还线程启动抛 `RuntimeError` 时保留未结清租约且不发布源服务；回退前双门 `can_schedule_seed` 为假时保留张量存储持有者并拒绝分配第二份模型。

### 源码位置

以下路径中未另注提交号的条目相对社区上游 `vllm-ascend@9228f19e`（`main` 逐行核验归档快照）的 `vllm_ascend/model_loader/`，当前 `main` 基线为 `vllm-ascend@d9945916`：

- `rfork/rfork_loader.py#L85-L404`、`#L729-L957`（归档快照 `9228f19e`）及 `vllm-ascend@d9945916:vllm_ascend/model_loader/rfork/rfork_loader.py#L604-L619`：`_RForkLoadCoordinator` 协调器、DeepSeek MTP/DSpark 权重归属恢复、原生 `hardware_profile` 判定、主加载流程、两轮清理回退安全门，以及 `d9945916` 新增的 MLA `W_UV`/`W_UK_T` 稠密化后处理。
- `rfork/session.py#L289-L478`、`#L588-L659`：后台快慢归还重试、`REJECTED` 与线程启动失败停止、延期补办与双槽端口服务启动。
- `weight_state.py#L310-L320`：与 NetLoader、BigTensorLoader 共用的运行期临时缓冲排除名单 `_RUNTIME_ONLY_TENSOR_NAMES`（`topk_indices_buffer`、`_rope_derived_cos_cache`、`_rope_derived_sin_cache`）。
- `rfork/safety.py#L9-L21`：可变权重统一绕过守卫 `mutable_weights_bypass_reason`（休眠模式、在线权重传输与 `enable_eplb`）。
- `rfork/local_weights.py#L61-L97`：Engram 宿主侧条件记忆表本地加载与清理释放。

**来源与结论对应：**

- 上游官方指南升级与滚动重启规则（含策略名隔离与排空要求）、主架构合入 PR `#12995` 与共享枚举内核 PR `#16734` [S1][S2][S3]。
- 协调器、MTP/DSpark 归属恢复、主加载流程与双门回退中止 [C4][C5]；后台快慢归还、延期补办与双槽服务启动 [C6][C7]。
- 共享运行期排除名单、可变权重统一守卫、Engram 宿主表加载实现与 `d9945916` MLA `W_UV`/`W_UK_T` 稠密化后处理 [C8][C9][C10][C11]。
- 早期七份补丁与衔接差异重放逐字节核验为开源退役前完成的确定性推导记录 [D]；升级切换时绝不以清空账本代替活跃读者排空，由显存裸地址直读机制推得 [I]。

**待核：**

1. 真实昇腾 NPU、CANN 与元戎数据系统环境下的五项现场验收记录（显存 Ex 登记注销与清理失败保活安全门、MTP/DSpark 归属恢复、Engram 宿主表回退释放、与默认加载的输出/logits 一致性、并发扩容长尾与被借源实例延迟影响）：本文档基于源码静态核验编写，尚缺真实 NPU 设备级集成实测，待实机补齐。
