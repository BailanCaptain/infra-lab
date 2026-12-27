---
id: rfork-startup
title: RFork 启动：准备模型以后才借源，失败后先清理再重建
type: feature
summary: >-
  新实例用 RFork 启动时，每张卡的 Worker 不会一上来就向协调器抢租约，而是先把空模型搭好、该转的布局转完并向传输引擎预登记显存，最后才去借源实例与防误删租约；借不到或读失败时，必须先把旧登记和五项进程全局状态彻底拆干净，才允许回退从磁盘重新加载，防止两份权重同时撑爆高带宽显存。
aliases:
  - RFork 启动
  - RFork load_model
  - RFork fallback
  - RFork late acquisition
  - RFork has no available
  - RFork fallback aborted
  - RFork 十步
  - RFork 晚申请
  - RFork 冷启动回退
  - shared_target
chapters: []
order: 30
sources:
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L1-L260'
  - 'https://github.com/vllm-project/vllm-ascend/pull/15935'
  - 'https://github.com/vllm-project/vllm-ascend/pull/21707'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L72-L142'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L309-L560'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L641-L746'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L747-L957'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/safety.py#L9-L21'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L115-L276'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L465-L559'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/types.py#L68-L81'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/planner_client.py#L137-L205'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L208-L273'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/local_weights.py#L61-L97'
  - 'vllm-ascend@9228f19e:examples/rfork/rfork_planner.py#L40-L80'
verified:
  - main
evidence: C
relations:
  - to: rfork
    kind: builds-on
    note: 总览先分清协调器、元数据 HTTP 与字节直读三条通道，本页按单卡真实启动顺序串起十步流程
  - to: npu-worker-lifecycle
    kind: builds-on
    note: RFork 只替换 Worker 启动里装权重那一步，须先看清建通信组、量显存与录图的前后位置
  - to: ascend-model-onboarding
    kind: builds-on
    note: RFork 启动路径的空模型构建、量化后处理与失败回退都依赖标准磁盘加载链路正常可用
  - to: sleep-mode
    kind: conflicts-with
    note: 启用睡眠模式会命中可变权重安全守卫，加载器在建会话前直接绕过 RFork 改走默认磁盘加载
contradicts: []
legacyAnchors:
  放到-glm-双机一次冷启动32-个会话各走一遍: 在哪一步决定回退到普通加载
  主模型和草稿怎样各走一次加载: 在哪一步决定回退到普通加载
  常见误解: 在哪一步决定回退到普通加载
  生产边界与防坑速查表: 在哪一步决定回退到普通加载
updated: '2026-12-03'
---

## 新实例怎么按序「先准备、再借租约、失败先拆干净」

[新实例 B](rfork.md) 打算从已经加载好权重的源实例 A（Seed）读取数据。A 能同时服务的读取者有限，借用名额也有期限。如果 B 还在分配显存时就申请租约，等待本地准备的时间也会占用 A 的名额。

所以每张 NPU 卡的 Worker 都先独立准备接收权重的空间。下文的十步启动流程可以分成几段来看。

1. 先在本卡高带宽显存（HBM）里把空模型架子搭出来；如果开了量化或需要昇腾分形排布（`FRACTAL_NZ`），就提前把空参数转成和 A 一模一样的推理态布局并等 NPU 流同步完成；
2. 接着把本地目的显存登记给底层传输引擎，顺手算出真实张量结构摘要并拼成最终配对键；
3. **直到这时**，才去找外部协调器（Planner）申请带有并发名额和有效期的防误删租约，按地址把 A 显存里的权重字节拉过来；
4. 万一集群里没有匹配的源实例，或者读到一半网络断了，**绝不能直接在原地套一层普通加载**，而是先把本轮登记的显存与进程全局引用拆得干干净净，再改回自动加载方式从共享存储重读一遍。

两条路最后的终点完全相同：把就绪的模型交回上层，并尝试把 B 自己也挂牌成新的源实例。但「模型装好了」和「成功挂牌当新源」是两件分开判断的事——即便挂牌失败，B 照样正常接推理流量。先把十步主干、两处提前离开与失败回退支路一次看全：

```wiki-diagram
file: rfork-startup
```

留意图左侧的三段竖条：第 1–6 步加上第 7 步前半段（登记显存与绑定配对键）全都在本卡悄悄干完，一秒钟的租约都不占；第 7 步后半段拿到租约后才进入「占着租约」区间；第 8 步读完就安排后台线程归还租约，不卡住主线程继续往下走。

在整条 [Worker 生命周期](npu-worker-lifecycle.md#一张卡上的-worker启动时按什么顺序做准备)里，RFork 只替换「装权重」那一站：建卡间通信组在它之前，量显存预算、建键值缓存（KV Cache）池与捕获昇腾计算图（ACLGraph）都在它之后，前后步骤照常运行，后续逐 token 推理速度也和从硬盘读出来的实例没有任何区别。

## 为什么不一上来就借

早期版本的直觉是「启动先问协调器有没有源实例，有再搭模型」，但当前上游主线（自 `v0.30.0` 起）反过来把借租约推迟到了第 7 步后半段。把两种顺序放在同一条时间轴上对比，利弊一目了然：

```wiki-diagram
file: rfork-fig-lease-window
```

把本地准备和显存登记全移到借租约之前，出于两层实打实的工程原因：

1. **没有本地空位，就没法算出真实的结构摘要。** 点对点直读必须把 A 显存里的字节写进 B 的具体显存地址。B 只有先搭好模型骨架、做好必要的布局转换，在预登记显存时扫出完整张量清单，才能算出**结构摘要（`structural_digest`）**并拼出最终配对键（`seed_key`）去问协调器。RFork 没法光靠一个模型名就把远端模型凭空「挂载」过来，搭模型和转布局的时间本身照付。
2. **租约既占有限并发名额，又在消耗倒计时。** 仓库自带的示例协调器对每个源实例默认只放 `1` 个借用名额，租约有效期（TTL）默认 `60` 秒。如果一上来就先占着租约，再慢吞吞搭模型、跑昇腾分形转换、向传输引擎登记几百个张量，宝贵的几十秒有效期全耗在本地准备上了——不仅自己容易在读权重前超时，还把同一个源实例的唯一名额死死堵住，让旁边同时扩容的实例全干等着。把准备和登记移出租约窗口后，租约只覆盖「拉清单、五门核对、分批直读与后台归还」这最短的一段。

当然，晚申请也有一笔必须提前算清的**固定代价**：如果集群里压根还没有同身份的源实例（比如整套集群第一次冷启动），B 依然会先干完搭模型、必要布局转换和显存预登记，直到第 7 步问协调器才扑空。当前主线不会把这份半成品空模型直接塞给普通加载器去填，而是先彻底拆干净再从头重建，所以**无源冷启动时，搭模型和布局后处理都要付两遍开销**。要判断这套机制在你的集群上到底省了多少、未命中多付了多少，可以开启调试日志对比搭模型、布局处理、借租约与直读各段的实测耗时（日志关键字见文末对照源码）。

## 十步各做什么，做完手里有什么

十步里每项细则都在本章对应专页展开（身份配对见[身份匹配](rfork-identity.md)，两条布局路见[张量布局](rfork-layout.md)，五门核对与显存保活见[传输与内存](rfork-transfer.md)，状态机与续租见[租约与生命周期](rfork-lifecycle.md)），这里专门把它们按真实启动先后串成一条线：

| 步 | 新实例 B 的单个 Worker 做了什么 | 做完这一步手里有什么 |
| --- | --- | --- |
| 1 | 命令行选中 `--load-format rfork`，从额外配置解析 `RForkConfig`（遇到未知键打印警告） | 解析完成的 RFork 配置对象 |
| 2 | 调用可变权重安全守卫检查睡眠模式、在线权重传输与动态专家负载均衡（`enable_eplb`） | 命中任一项就直接改走默认磁盘加载，不建会话、不挂牌当源 |
| 3 | 为本次加载建立独立会话（主模型与草稿模型各持一份）、读取主模型已登记显存区间，并给进程级全局状态拍快照 | 配置兼容性指纹、协调器客户端、传输后端外壳（此时**尚未导入** `yr.datasystem`）；会话处于 `INITIALIZED` |
| 4 | 在卡上搭空模型骨架（开启 Engram 条件记忆卸载时，构造失败不可回退）；DeepSeek 多词元预测（MTP）或轻量投机草稿头（DSpark）按磁盘清单恢复权重归属；开启 Engram 时从本地加载宿主侧 CPU 表 | 本轮尝试的空模型对象与本地已加载的宿主表 |
| 5 | 检查草稿模型的所有可传权重是否已经完全落在主模型已登记区间内（开 Engram 时经协调器核对全卡结论一致，分裂则直接中止） | 若整份共用就直接切 `eval()` 交回（日志记 `source=shared_target`），后面 6–10 步全跳过 |
| 6 | 需要先转布局的模型（开量化、`weight_nz_mode == 2` 或硬件强制 `FORCE_NZ`）对空参数跑完加载后处理，并调 `torch.npu.synchronize()` 等异步转换落盘 | 空位已变成和源实例 A 一模一样的推理态布局 |
| 7 | 先向传输引擎预登记本地目的显存（**首次登记时才懒导入 `yr.datasystem` 并初始化原生传输引擎**）、算出结构摘要绑定最终 `seed_key`，再向协调器申请租约 | 会话经 `CLEANUP_REQUIRED` 进入 `REGISTERED`，拿到租约进入 `LEASED`（按需启动后台续租线程）；或明确未拿到租约 |
| 8 | 找源实例 A 的 HTTP 接口拉张量清单，过五道铁门逐项核对（含逐张量 NPU 格式），再切段分批同步直读 | 真实权重字节已落进本卡显存；会话进入 `TRANSFERRED`，停续租并把还租约甩给后台线程 |
| 9 | `processed` 路径按需刷新平坦化量化（FlatQuant）宿主标量；`checkpoint` 路径补跑适用后处理（临时跳过未量化 MoE 重复转置）；最后切 `eval()` 并打印有界布局摘要 | 可以立刻交回上层做推理的完整模型与最终结构摘要 |
| 10 | 交回模型前尝试把 B 自己发布成新源实例（`checkpoint` 路径或回退新加载模型会先重新登记显存；租约未确认归还则记为延期发布），并打印加载汇总 | 发布可能已启动、延期或失败，**三种结果都不影响模型照常交回服务** |

把同样的十步套进线上最常见的三种结局，立刻就能看清哪些步一定会跑、哪些步会白跑：

| 运行结果 | 实际走完的步骤 | 最终状态与开销 |
| --- | --- | --- |
| 借到了源实例，直读成功 | 1–10 步全走完 | 权重直接来自邻居显存；还租约走后台异步线程，确认后 B 自动当上新源 |
| 协调器里没有匹配的源实例 | 1–7 步，随后触发回退 | 第 4 步（要转布局时还有第 6 步）与第 7 步预登记白做一遍；彻底清理后改走默认磁盘加载，加载完再尝试当源 |
| 借到了租约，但读到一半断线 | 1–8 步，随后触发回退 | 旧租约交给后台继续归还；彻底清理后改走默认磁盘加载，加载完再尝试当源 |

## 两处提前离开，不是漏了步骤

如果日志里发现某张卡压根没走到第 7 步就结束了，先别急着当成异常，很可能是命中了下面两处正常的提前出口：

- **第 2 步：命中可变权重安全守卫，整体绕过 RFork。** RFork 要求源实例的权重显存地址在服务期间稳如磐石。只要开启了[睡眠模式](sleep-mode.md)（`enable_sleep_mode`，休眠会释放/迁移物理页）、在线权重热更新（`weight_transfer_config`）或动态专家负载均衡（[EPLB](eplb.md)，`parallel_config.enable_eplb`），加载器会在建会话之前直接告警并改走[默认磁盘加载](ascend-model-onboarding.md)，不建会话也不发布源实例（注意当前主线已删除早期按 V1 EPLB 附加字段单独绕过的旧分支，统一收口到这三项；该路径下默认加载自身出错会直接抛异常）。
- **第 5 步：投机解码草稿模型整份共用主模型显存，零传输直接交回。** 开启[投机解码](speculative-decoding.md)时，主模型和草稿模型各持一个独立会话。如果草稿模型所有需要传输的 NPU 张量都完全落在主模型已经登记过的显存区间内，且不存在未豁免的宿主张量，加载器就直接切 `eval()` 交回并记 `source=shared_target`（若启用 Engram，还须经协调器确认所有卡判定一致，一旦出现部分卡可复用、部分卡不可复用则直接报错中止）。这条路不登记、不借租约、不重跑后处理也不发布草稿源；若只是部分共享，则继续走完后续步骤，仅传输草稿独有的那部分张量（见[传输与内存](rfork-transfer.md#主模型和草稿模型共享地址时谁登记谁来传)）。

## 借不到或读失败：先拆干净，再从磁盘重来

线上最容易犯的一个直觉错，是觉得「既然没借到权重，把 Python 里的 `model` 变量 `del` 掉，再调默认加载器重读一遍不就行了？」

绝对不行！当一个大模型骨架已经在昇腾 NPU 上搭出来、甚至已经向底层传输引擎登记过显存时，它背后还死死拴着两套隐形引用：一是传输引擎为了防止远端直读踩到悬空地址而钉住的底层显存持有者，二是模型构造期间顺手写进进程级全局表里的前向上下文、专家层列表、旋转位置编码缓存和编译器钩子。如果不把这些钉子全部拔干净就直接让默认加载器再建一份模型，旧模型那几十 GiB 显存根本放不掉，**两份完整权重瞬间同时挤在一张卡上，立刻显存溢出（OOM）崩溃！**

所以失败回退必须严格走完「先过清理双门 → 恢复进程全局状态 → 释放显存 → 改回自动加载」这条防重分配链条：

```wiki-diagram
file: rfork-startup-fallback
```

先划清「哪些错根本不准回退，直接报错中止」：如果缺少三项必填配置（模型地址、部署策略名、协调器地址）或严格类型参数非法，进程在建会话时直接抛出 `RForkConfigurationError` 中止启动，绝不静默掩盖配置错误。只有未拿到租约或遇到可恢复异常（导入错误、网络/系统 IO 错误、运行时或数值错误）时，才进入上图回退流程：

1. **最多试两轮的「清理双门」（会话已建起时）**：依次停掉本地源服务、安排后台归还租约、向传输引擎注销本轮登记的显存块。能否放行默认加载，严格卡死在**「源服务已停且显存登记已注销」（`service_stopped && memory_reset`）**这两道门——只要其中任意一道两轮后仍清不干净，加载器就宁可保活旧显存并**直接报错中止启动**，绝不冒险再分配第二份模型！这是防 OOM 的刻意护栏，切勿为了绕过报错删掉它。至于「租约一时还没收到归还确认」，已经交给后台线程慢慢重试，不挡回退。
2. **只要第 4 步开始搭过模型，立刻按第 3 步快照恢复五项进程级状态**：

| 必须恢复或释放的资源 | 不清理会出什么事 |
| --- | --- |
| 编译前向上下文与全局 MoE 层列表 | 半成品层对象已经注册进 `static_forward_context` 与 `static_all_moe_layers`，会拽着旧层不释放且污染后续图编译 |
| vLLM `_ROPE_DICT` 与昇腾三项 RoPE 缓存 | 搭模型会改写 `_ROPE_DICT`，并替换 `_cos_sin_cache`、`_cos_cache`、`_sin_cache` |
| PyTorch 图捕获编译器（Dynamo）字节码钩子 | 按快照保留原有钩子，精准摘除挂在本轮废弃模块上的新钩子 |
| Engram 宿主侧 CPU 表（安全门通过且模型非空时） | 调 `release_local_weights` 关闭本轮新建的宿主表，同时保留主模型所属的共享表 |
| 传输后端持有的底层显存引用 | 在显存注销成功前继续钉住底层显存，防止悬空访问 |

模型哪怕在第 4 步构造半途就抛错（变量还没来得及赋值），前几项进程级表依然会按快照恢复；唯一例外是开启 Engram CPU 卸载且模型在构造途中崩溃——此时半截宿主内存无法安全关闭，加载器会直接中止并要求重启 Worker。

3. **回收显存，换上「洗干净」的自动加载配置重来**：清理双门通过后，加载器销毁半成品模型引用，连续跑 **4 轮 Python 垃圾回收（`gc.collect()`）** 并调 `torch.npu.empty_cache()` 清空 NPU 缓存池（分配器边界见 [CANN Runtime 与任务下发调优](ascend-runtime-and-tuning.md)）。接着把原加载配置浅拷贝一份，将加载方式改为 `"auto"`、清空 `model_loader_extra_config`（防止绕一圈又跳回 RFork），再交给 vLLM 默认加载入口从共享存储读盘（此时磁盘路径、权重文件和主机页缓存条件必须照常可用，见[主机内存、大页与 IPC 稳态](host-memory-and-hugepages.md)）。如果默认磁盘加载自己也失败，当前主线不再套壳包装，直接向外抛出原始异常堆栈——排查时务必同时看前面 RFork 为何触发回退的警告和后面的磁盘加载原始堆栈。
4. **回退加载完，还要过三道门槛才尝试挂牌当新源**：默认加载成功后，必须同时满足**会话已建立、回退清理通过安全门、且第 4 步模型状态准备原本已跑通**（例如未在 checkpoint 归属恢复时出错），才会为新模型重新登记整份显存并尝试发布源实例；租约仍在后台归还就记为延期发布。顺带留意一个常被误解的细节：由于 `yr.datasystem` 是延迟到第 7 步首次登记显存时才懒导入的，如果机器忘装元戎传输库，报错时会话和空模型其实已经建好了，所以它会先走完清理回退并完成默认加载，只是第 10 步发布源重登记时仍会因缺包失败（模型照常交回）；只有第 3 步建会话本身就失败时（例如并行组未初始化或复用身份冲突的旧会话），会话才保持 `None`，跳过清理也不做源发布。

## 「没有可用 seed」有三类来源，要靠旁边的日志分开

第 7 步没拿到租约时，加载器都会统一转入回退，并打印一条未命中提示（`RFork main/draft seed acquisition was unsuccessful; loading locally.`——注意这句只表示转走本地默认加载，并不承诺之后一定能成功当上源实例）。线上千万别一看到这句就断定「协调器里没源」，因为背后其实藏着**三类完全不同的真实原因**，必须结合紧邻日志区分（也可对照[RFork 排障](rfork-troubleshooting.md)与[推理工作台](#/tools)）：

| 真实来源 | 现场到底发生了什么 | 旁边日志能看到什么线索 |
| --- | --- | --- |
| 1. 协调器正常回 `404` | 问到了，但协调器名册里确实没有 `seed_key` 对得上且还有空闲名额的源实例（例如首次冷启动） | 客户端只在 `DEBUG` 记一笔，默认日志没有额外警告；若已有热源却回 404，直查两端配对键（见[身份匹配](rfork-identity.md)） |
| 2. 问协调器时出错 | 网络超时/断连、返回 `200`/`404` 以外的状态码，或响应头缺字段、端口越界（不在 `1..65535`）、rank 为负、可选 `LEASE_TTL_SEC` 非法 | **每一个**出错的 Worker 都会打印一条 `WARNING`（`RFork planner seed acquisition failed`）并写明具体原因 |
| 3. 本地会话自己挡回，压根没发请求 | 会话已关停、上一轮后台归还线程还没退出、手里仍有未结清旧租约，或状态不在 `REGISTERED` | 前三种静默返回 `False`（须往前翻本进程更早的归还日志）；状态不是 `REGISTERED` 时打一条 `ERROR`（见[租约与生命周期](rfork-lifecycle.md)） |

此外还有一个极容易误判全集群状态的日志暗坑：**在默认 `INFO` 级别下，无论是未命中提示还是最终的 `source=` 加载汇总，都只在张量并行组第 `0` 号卡（`tp_rank == 0`）上打印**，其余卡以及所有「拿到租约」日志都在 `DEBUG` 级别！因此绝不能看到默认日志里只有寥寥几行未命中，就以为别的卡都借成功了——逐卡统计全集群借用与回退结果，必须开启 `VLLM_LOGGING_LEVEL=DEBUG`，按 `global_rank`、主/草稿角色和最终 `source=` 逐会话核对。

关于双机 16 卡 `GLM-5.3-Flash`（TP8 / DP2 / EP16、W8A8、3 步 MTP）共 32 个会话冷启动、MTP 草稿为何不走第 5 步全共享早退，以及 TP8 下默认 `INFO` 仅见 4 行未命中与 4 行汇总的完整推演，已归档至 [GLM-5.3-Flash 分册六：双机 16 卡 RFork 同构扩容推演与两本账](glm-5-3-flash-ascend-runtime.md#双机-16-卡-rfork-同构扩容推演与两本账)。

## 在哪一步决定回退到普通加载

排查 RFork 冷启动变慢、回退中止、草稿未跳过或日志行数异常时，先逐条核对下表（四版本演进差异见文末折叠区）：

| 常见现象或误解 | 底层真实机制与风险 | 推荐处理策略 |
| --- | --- | --- |
| 以为「没借到源实例就等于什么都没干」 | 借租约排在搭空模型、必要布局后处理与目的显存预登记之后；冷启动无源时前 7 步已做完，回退后要重做一遍 | 用调试日志的分段耗时实测冷/热启动收益；单实例无扩容集群不要硬开 RFork |
| 以为「失败回退就是在同一份空模型上重读磁盘」 | 当前主线严禁复用半成品模型，必须过「停源服务且显存已注销」双门、恢复 5 项全局状态并清空缓存池后才重建 | 遇到 `fallback aborted` 时排查显存注销/停服务根因，**绝不要删掉双门保护** |
| 以为配了 `dynamic_eplb` 等 V1 附加字段仍会触发 RFork 绕过 | `AscendConfig` 虽保留运行期字段，但 RFork 已移除旧 MRV1 附加绕过分支，统一只检查休眠、在线换权重与 `enable_eplb` | 检查是否命中上述三项可变权重开关；别靠旧附加字段指望自动绕过 |
| 看到默认日志只有几行未命中，就以为别的卡都借成功了 | 默认 `INFO` 下未命中提示与 `source=` 汇总都只在 `tp_rank == 0` 打印，`lease acquired` 全程为 `DEBUG` | 开启 `VLLM_LOGGING_LEVEL=DEBUG`，按 `global_rank`、主/草稿角色和 `source=` 逐卡核对 |
| 看到第 10 步源服务启动失败，就以为必须重启重新加载模型 | 模型交回与挂牌当源解耦；源服务启动失败或延期只影响对外借出，本机模型照常接推理请求 | 单独核对推理接口健康状态；仅在需要本机充当源实例时再排查端口与协调器上报 |
| 漏装 `yr.datasystem` 或配错三项必填参数时的行为混为一谈 | 缺三项必填或严格项非法在建会话时抛 `RForkConfigurationError` 直接中止；`yr.datasystem` 在第 7 步懒导入，缺包会先走已有会话清理并回退磁盘加载，仅第 10 步挂牌失败 | 配置错修启动参数；缺元戎传输库补齐依赖后再启用 RFork |

## 对照源码

### 怎么开

- `--load-format rfork` 选中 `RForkModelLoader`，在 `__init__` 里从 `--model-loader-extra-config` 解析 `RForkConfig` 并警告未知键；缺必填项 `model_url`、`model_deploy_strategy_name`、`rfork_scheduler_url` 或严格参数非法时，`RForkSession` 构造直接抛 `RForkConfigurationError` 中止启动（不继承 `ValueError` / `RuntimeError`）。完整 `13` 项参数见[配置与部署](rfork-config.md)。
- 绕过守卫统一在 `safety.py:mutable_weights_bypass_reason` 检查 `enable_sleep_mode`、`weight_transfer_config is not None` 或 `parallel_config.enable_eplb`；PR `#21707` 已移除旧 Model Runner V1 按 `dynamic_eplb`、`expert_map_record_path`、`expert_map_path` 单独绕过的分支。
- 第 6 / 9 步由 `_requires_processed_layout_transfer` 分流；回退由 `_make_fallback_load_config` 浅拷贝 `LoadConfig`、设 `load_format = "auto"` 并清空 `model_loader_extra_config` 后调 `_load_with_default_loader`（默认加载失败直接向上抛原始异常）。

### 会报什么错

| 日志或报错原文 | 级别 | 对应阶段与含义 |
| --- | --- | --- |
| `RFork transfer is disabled when %s is enabled; using the default model loader.` | warning | 第 2 步命中可变权重守卫，整体绕过 RFork |
| `RFork planner seed acquisition failed: …` | warning（每卡） | 第 7 步向协调器申请出错（网络、非 200/404、缺头、非法端口/rank/可选 `LEASE_TTL_SEC`） |
| `RFork seed acquisition requires registered buffers; state=…` | error | 会话状态不是 `REGISTERED`，本地挡回未发请求 |
| `RFork %s seed acquisition was unsuccessful; loading locally.` | TP0 info，其余 debug | 第 7 步未拿到租约（`source=local`），三类原因须结合相邻日志区分 |
| `RFork transfer failed: …, clean up and fall back to default loader` | warning | 可恢复异常触发回退（`source=fallback`）；第 10 步发布出错不回退 |
| `RFork fallback aborted because seed service or registered memory cleanup failed; …` | 抛 `RuntimeError` | 两轮清理后仍未过 `service_stopped && memory_reset` 双门，拒绝分配第二份模型 |
| `RFork %s model loaded from %s is ready, but seed service startup failed; inference can continue.` | warning / exception | 第 10 步挂牌失败或抛错，模型仍照常交回 |
| `RFork seed promotion is deferred until the source seed lease is released; …` | debug | 归还租约尚未确认，发布记为延期等待后台补办 |
| `RFork cannot prepare a finalized session for fallback.` | error | 会话已关停（`FINALIZED`），清理全计失败并拒绝回退 |

### 开销和什么时候别开

- 晚申请把 `register_destination` 放在建模型、状态恢复、本地宿主表与布局同步之后、`acquire_seed` 之前；示例协调器默认 `lease_ttl_sec = 60`、`default_resource_points = 1`（支持 `RFORK_MOCK_LEASE_TTL_SEC` / `RFORK_MOCK_DEFAULT_RESOURCE_POINTS` 覆盖）。
- 开启 `VLLM_LOGGING_LEVEL=DEBUG` 后可提取逐卡分段耗时：`model initialization took`、`model layout processing took`、`seed acquisition took`、`model registration and transfer took`、`RFork transfer stages`（含 `registration` / `metadata` / `read`），并与 `_log_rfork_load_summary` 的 `source=` 及 `global_rank` 交叉核对。
- 单实例无扩容、无热源首次冷启动或启用可变权重特性时无法从 RFork 受益；回退清理最多试 `FALLBACK_CLEANUP_MAX_ATTEMPTS = 2` 轮，通过后执行 `4` 轮 `gc.collect()` 与 `torch.npu.empty_cache()`。

### 源码位置

下表行号锚定于社区上游 `vllm-ascend@9228f19e`（`main` 逐行核验归档快照）的 `vllm_ascend/model_loader/rfork/`（另注除外）；当前 `main` 基线为 `vllm-ascend@d9945916`（额外包含 `rfork_loader.py#L604-L619` 的 MLA `W_UV`/`W_UK_T` 稠密化处理，详见[版本维护](rfork-maintenance.md)与文末版本差异）：

| 阶段 | 入口 | 关键职责 |
| --- | --- | --- |
| 1–2 配置与绕过 | `rfork_loader.py#L641-L667`、`safety.py#L9-L21` | 解析 `RForkConfig`、警告未知键与统一三项可变权重绕过检查 |
| 3 建会话与快照 | `rfork_loader.py#L452-L492`、`#L674-L728` | `_snapshot_process_global_model_state`、`_ensure_rfork_session` 与主模型区间查询 |
| 4–6 搭模型、共享早退与布局 | `rfork_loader.py#L775-L832`、`local_weights.py#L61-L97` | `initialize_model`、MTP/DSpark 归属恢复、Engram 宿主表、`_RForkLoadCoordinator` 共享一致性校验、`process_weights_after_loading` + `synchronize` |
| 7–10 预登记、借租约与发布 | `rfork_loader.py#L833-L877`、`session.py#L115-L276`、`transfer_backend.py#L208-L273` | 首次 `register_destination` 懒导入 `yr.datasystem` → `acquire_seed` → `transfer_from_seed` → 收尾、`eval()` 与源发布 |
| 回退清理与重建 | `rfork_loader.py#L72-L142`、`#L309-L560`、`#L878-L957`、`session.py#L465-L559`、`types.py#L68-L81` | `RFORK_FALLBACK_EXCEPTIONS`、双轮 `prepare_for_fallback`、`can_schedule_seed` 双门、恢复 5 项全局表、4 轮 GC 与默认重建 |
| 三类未命中与示例协调器 | `planner_client.py#L137-L205`、`examples/rfork/rfork_planner.py#L40-L80` | `404` vs `WARNING` 客户端分流、可选 `LEASE_TTL_SEC` 与示例协调器 `60s` / `1` 名额默认值 |

**来源与结论对应：**

- 上游 RFork 官方指南（启动工作流、共享草稿 `shared_target` 与 Engram 边界）及 PR `#15935`（会话生命周期与晚申请）、`#21707`（统一 `enable_eplb` 绕过）[S1][S2][S3]。
- 十步加载编排、`_RForkLoadCoordinator`、`RFORK_FALLBACK_EXCEPTIONS`、配置与会话创建、布局分流、安全守卫、五项全局状态快照恢复与默认重建 [C4][C5][C6][C7][C8]。
- 先登记后借租约、会话拦截门禁、双轮清理与 `can_schedule_seed` 双门、协调器 `404`/错误分流、`yr.datasystem` 懒导入、Engram 宿主表加载释放与示例协调器默认值 [C9][C10][C11][C12][C13][C14][C15]。
- 无源冷启动须付两遍模型与布局准备开销由十步与回退重建流程静态推得 [D]；生产环境协调器名额/TTL、及真实集群上晚申请节省与未命中代价的定量耗时曲线缺实测 [I]。

**待核：**

- 生产环境协调器的实际并发借用名额、租约有效期与 `LEASE_TTL_SEC` 续期策略（仓库仅含示例协调器默认值 `1` 名额 / `60` 秒）。
- 同配置真实集群上开启 `VLLM_LOGGING_LEVEL=DEBUG` 测得的冷启动回退代价与热扩容端到端耗时收益曲线。
