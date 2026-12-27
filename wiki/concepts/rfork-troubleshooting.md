---
id: rfork-troubleshooting
title: RFork 排错：从第一条异常还原版本、阶段与资源状态
type: feature
summary: >-
  线上看到 RFork 告警或「传输失败、回退默认加载」时，最后一行汇总几乎永远不是根因。本页用白话拆解六类截然不同的失败与假成功出口——配置硬中止、借前登记失败、借源扑空、借后三步共用传输失败、回退双门拦停与还租约受阻——手把手教你按卡号、角色与时间倒查首错并快速定界。
aliases:
  - RFork 排错
  - RFork 报错
  - RFork troubleshooting
  - RFork transfer failed
  - RFork startup failed
  - RFork cleanup failed
  - RFork 卡住
  - RFork OOM
  - RFork 400
  - RFork 404
  - destination registration failed
  - RFork 首错定位
  - RFork 400 404
chapters: []
order: 100
sources:
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L1-L260'
  - 'https://github.com/vllm-project/vllm-ascend/pull/12995'
  - 'https://github.com/vllm-project/vllm-ascend/pull/15439'
  - 'https://github.com/vllm-project/vllm-ascend/pull/16734'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L111-L204'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L641-L957'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/safety.py#L9-L21'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L115-L864'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/planner_client.py#L137-L287'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/seed_client.py#L24-L110'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/manifest.py#L87-L214'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L227-L876'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/weight_state.py#L311-L485'
  - 'vllm-ascend@9228f19e:examples/rfork/rfork_planner.py#L254-L567'
  - 'vllm-ascend@9228f19e:tests/ut/model_loader/rfork/test_rfork_planner.py#L44-L279'
  - 'vllm@c410543d:vllm/envs.py#L912'
verified:
  - main
evidence: C
relations:
  - to: rfork-startup
    kind: builds-on
    note: 报错必须落在真实启动阶段上，后续回退读盘可能掩盖最初的失败点
  - to: rfork-transfer
    kind: builds-on
    note: 显存登记失败与借后三步传输失败分属不同汇总原因，须沿传输阶段倒查首错
  - to: rfork-lifecycle
    kind: builds-on
    note: 租约未释放、模型加载失败和未能挂牌当源是三种不同状态，恢复措施也不同
  - to: rfork-config
    kind: builds-on
    note: 多数定位需要同时拿到两端参数、四类端口与协调器配置，不能只看接收方
  - to: inference-troubleshooting
    kind: builds-on
    note: RFork 排障承接全站「先固定版本、再按首错定位阶段」的证据化排障方法
  - to: device-memory
    kind: builds-on
    note: 回退阶段显存溢出与回滚不完整须结合 NPU 显存分配快照、双保活列表与全局引用共同判定
  - to: cann-hccl
    kind: builds-on
    note: 多卡初始化日志静默或卡住时，须将 RFork 读数据等待与其余卡等待 HCCL 集合通信区分开
contradicts: []
legacyAnchors:
  放到-glm-双机32-份租约16-个-rank-各查各的: 多卡与主草双会话怎样串起日志
  用-rank模型角色和租约标识串起启动日志: 多卡与主草双会话怎样串起日志
  哪些结论还要到现场核: 对照源码
  常见误解: 从故障信号判断下一步检查项
  生产边界与防坑速查表: 从故障信号判断下一步检查项
updated: '2026-12-03'
---

## 为什么不能只盯着最后一行 `transfer failed` 排错

日志只留下 `RFork transfer failed: ..., clean up and fall back to default loader`。这行能说明加载器进入了回退流程，却没有告诉你是租约、地址登记还是传输先出了问题。

在社区上游 `main`（当前基线 `d9945916`，逐行核验归档快照 `9228f19e`）实现里，很多截然不同的故障最后都会汇总成同一句笼统警告，甚至根本不打回退警告。可以按以下顺序缩小范围：**先固定代码版本 → 再从笼统汇总按同一张卡、同一个角色倒查第一条具体异常 → 最后核清失败后模型、租约和显存各停在什么状态**（整体方法承接全站[推理排障总入口](inference-troubleshooting.md)，也可先用[推理工作台](#/tools)交叉核对启动参数）。

先把全链路的**六类真实失败与假成功出口**摊在一张漏斗图里，一眼看清最后那句话到底把哪些阶段折在了一起：

```wiki-diagram
file: rfork-troubleshooting
```

顺着这张漏斗图，拿到一条告警时先对准它落在这六类出口里的哪一类：

1. **配置或协调硬中止（不打回退汇总、直接退出启动）**：加载器初始化或建会话时缺少三项必填项或严格类型项非法（抛 `RForkConfigurationError`），或者开启 Engram 多卡协调失败（`_RForkLoadAborted`）、CPU 卸载半途构造失败，进程直接退出，绝不静默回退读盘。
2. **借租约前本地登记失败（汇总写 `destination registration failed.`）**：`register_destination` 在向协调器借源之前就会跑。它**未必**总带前置 `ERROR`——混合设备检查、旧登记清理或批量注册出错会先打具体错误；但如果会话状态不在 `INITIALIZED`、残留未结清租约或关停信号已置位，它会静默返回 `False` 直接落进这句汇总。
3. **根本没借到源实例（不打 `transfer failed.`，走 `loading locally`）**：协调器回 404 说没有匹配源、借源请求本身出错、响应头或可选 `LEASE_TTL_SEC` 非法、续租线程启动失败或会话状态挡回，都会折算成未命中支路，清理后直接读盘——正常的首次冷启动也走这条路。
4. **借到源后的三步传输失败（汇总一字不差都写 `transfer failed.`）**：拉取 HTTP 清单、过五道清单校验门、第 $k$ 批同步直读这三步，哪一步检查不过都会先记一条具体 `ERROR`，再统一汇成 `transfer failed.`。如果代码在传输途中直接抛了可恢复异常（如源 URL 非法、取不到底层 `storage owner` 或同名张量冲突），汇总原因栏则会直接打印该异常原文。
5. **回退清理未过双门被拦停（`RFork fallback aborted`）**：出现在回退汇总之后。只要本地源服务没停干净或已登记显存没注销干净，安全门就会拒绝分配第二份模型并直接中止启动——注意这只证明旧资源没撤净，不能直接反推已经发生显存溢出（OOM）。
6. **权重其实借成了，只是还租约或挂新源受阻（假失败 / 假成功）**：字节全部读完后，后台还租约被永久拒绝（如收到 `400`）或首次挂源遇暂态错，**模型照常推理，连回退都没有**，只是新实例暂不向外借权重（对应总览[「成功」至少有四种](rfork.md#成功至少有四种不能压成一个开关)）。

## 报障时一次交齐这些证据，少走八成弯路

拉群排查前，先按这张清单把证据一次收齐（尤其是**日志级别**——因为默认 `INFO` 级别下，「未借到源实例」的加载层汇总只在张量并行 0 号卡 `tp_rank == 0` 上打印，其余卡全部静默在 `DEBUG`，协调器回 404 时客户端也只记 `DEBUG`）：

```text
RFork 代码提交 / 四版本窗口位置（v0.30.0 / v0.32.0rc / v0.34.0 / main）：
vLLM、vllm-ascend、torch / torch_npu、CANN、YuanRong 版本：
设备型号；实例 / 节点 / Worker 拓扑；主模型还是草稿（draft）模型：
global_rank / TP rank / PP rank / EP rank：
两端模型内容版本、dtype、量化、TP/PP/DP/EP、NZ、EPLB 与完整启动参数（凭据脱敏）：
协调器（Planner）是示例实现还是生产自研；租约有效期、心跳有效期、是否多副本：
源实例（Seed）元数据 IP:端口 与 传输引擎会话端点；当前日志级别（INFO 还是 DEBUG）：
最早具体异常前后的完整日志（按卡号和主/草稿角色分开保留，保留 lease= 哈希摘要）：
最终结果（退出 / 回退成功 / 推理可用仅未挂源 / 卡住）及与默认加载的对照：
```

脱敏租约凭据时切忌把所有卡的标识擦成同一串：日志里的 `lease=` 字段本身已经是 `USER_ID` 的 SHA-256 前 12 位摘要，直接保留就能跨端对号。如果手里只有孤零零一行警告，先补齐前置日志，不要靠猜补全调用链路。

## 第一遍读日志：按真实分支认出走到了哪一步

多卡并发启动时日志会交错穿插。第一遍读日志的诀窍是：**先锁定同一张卡（`global_rank` / `TP/PP/EP rank`）和同一个角色（主模型或草稿），找到最靠下的一条进展里程碑，再看紧跟其后的第一条异常**（绕过、未命中与传输失败分属不同分支，单次启动不会同时出现）：

| 里程碑或分支（按主干先后） | 看到它能确定什么 | 原理与排查入口 |
| --- | --- | --- |
| 建模前命中可变权重守卫绕过 | 开了休眠模式、在线换权重或 `--enable-eplb`，直接打 warning 切默认加载，不建会话、不搭空模型 | [启动 · 两处提前离开](rfork-startup.md#两处提前离开不是漏了步骤) |
| 空模型骨架造好 / 选定处理后布局 | 初始化或布局准备完成，**尚无任何真实权重字节写入** | [布局 · 两条路](rfork-layout.md#两条路后处理放的位置不同) |
| 首次登记初始化原生引擎并绑定 `seed_key` | 首次登记时才导入 `yr.datasystem` 并初始化引擎；成功说明显存已登记且结构摘要已绑定 | [传输 · 第一步](rfork-transfer.md#第一步先把-b-的空位登记给传输引擎) |
| 向协调器借源失败或被会话挡回（未命中支路） | 请求出错、响应头/可选 `LEASE_TTL_SEC` 非法、续租线程启动失败或会话不在 `REGISTERED`；转入 `loading locally` | [身份 · 没借到要分清](rfork-identity.md#没借到要分清钥匙没算出来匹配不到还是根本没问成) |
| 没有可用源实例（未命中支路） | 未拿到租约，清理后切默认读盘；正常首次冷启动也走这条路 | [启动 · 三类来源](rfork-startup.md#没有可用-seed有三类来源要靠旁边的日志分开) |
| 向源实例拉元数据清单出错 | HTTP 控制通道出错（主线只走 `/get_rfork_transfer_engine_info`，错键直回 `404`，旧单独 shape 接口已移除），还没进数据面 | [传输 · 第二步](rfork-transfer.md#第二步用-http-向-a-要清单) |
| 五门清单核对不通过 | 两端名字、五元组、类型或昇腾格式对不上，在写第 1 字节前就被拦下 | [传输 · 第三步](rfork-transfer.md#第三步第一个字节写进来之前整份清单要过五道门) |
| 第 $k$ 批同步直读失败 | 第 $1$ 到 $k-1$ 批已写入 B 的显存，第 $k$ 批写入状态未知 | [传输 · 第四步](rfork-transfer.md#第四步大张量切成不超过-1-gib-的段再按批读) |
| 可恢复异常触发回退汇总 | 打印 `RFork transfer failed: ..., clean up and fall back`，随后进入清理与安全双门 | [传输 · 任何一步失败](rfork-transfer.md#任何一步失败先撤销再回退) |
| 回退被安全双门挡下 | 出现在回退汇总之后：服务未停净或显存未注销，抛 `RFork fallback aborted` 拒绝再分配第二份模型 | [传输 · 任何一步失败](rfork-transfer.md#任何一步失败先撤销再回退) |
| 同步直读全部完成 / 挂源延后（成功支路） | 数据面已读完；若后台还租约尚未确认则暂标 `DEFERRED` 延后挂源，模型照常交回推理 | [传输 · 传完了](rfork-transfer.md#传完了只说明这些读都成功返回了) |

拿一段四行示意日志练一次手（中文转述）：① `0.8s` 显存登记完成 → ② 第 `7/12` 批读失败，附带该批首末权重名和底层返回码 → ③ 汇总告警：原因栏写 `transfer failed.`，清理后回退 → ④ 默认加载日志。怎么判？最靠下的里程碑是 ①，紧跟的第一条异常是 ②——这说明借源、拉清单、五门核清单全都过了，故障铁定落在数据面分批直读上；前 6 批已写入显存、第 7 批未知（对应上图右侧剖面），第 ③ 条汇总没有提供任何新信息，下一步直查两端传输引擎端点和返回码，不要在 HTTP 端口上浪费时间。

## 明明有源实例却没借到：分清五种未命中原因

以下五种情况都会让 `session.acquire_seed()` 返回 `False` 并落入 `loading locally` 支路（绝不打 `transfer failed.`）：

1. 协调器明确回 **404**（每张卡仅打一条 `DEBUG` `RFork planner has no available seed`）；
2. 网络异常，或状态码既非 `200` 也非 `404`（打 `RFork planner seed acquisition failed` warning）；
3. 响应头缺项，或端口/rank 非整数、端口 $\le 0$ 或 $> 65535$、rank $< 0$；如果前四项合法但可选 `LEASE_TTL_SEC` 非法，客户端记 warning 的同时会立刻尝试退还那张已分配的租约；
4. 拿到有效 `LEASE_TTL_SEC` 后，后台续租线程启动失败（记异常并安排后台归还）；
5. 会话自身挡回申请：状态不在 `REGISTERED` 时打一条 `ERROR`；若关停已开始、上一轮归还线程仍存活或残留未结清租约，则静默返回 `False`。

看到 `loading locally`（仅 `tp_rank == 0` 打 `INFO`）时，务必先往前翻同卡是否有客户端 warning 或会话 `ERROR`（注意：如果源地址在后续拼装 URL 时因端口冲突或带凭据抛 `ValueError`，则会走 `RFork transfer failed` 回退汇总而非未命中支路）。确定确实是「匹配不到」后，再逐项拿证据排查候选原因：两端配置指纹或结构摘要不同、分片编号或主/草稿角色不同、源实例首次登记失败或心跳超时转入排空态（`draining`）、同键名额已满，或请求打到了状态未互通的另一个协调器副本。**千万别为了提高命中率去删配对键里的 rank 或放宽量化指纹**——那会直接拆掉防抄错权重的护栏。

## 清单、登记与分批直读报错：按通道对号查首错

**通道 ② 元数据与五门清单报错**（先对照 [RFork 总览版本差异](rfork.md#版本差异)确认两端版本，如果本机回环健康检查通但跨机不通，先查对外公布地址、监听网卡与[四类端口](rfork-config.md#四类端口谁监听谁来连由什么决定)）：

| 报错现象 | 最小首取证据 | 严禁做的事 |
| --- | --- | --- |
| 元数据非 `200`（含错 `seed_key` 回 `404`） | 源实例地址、查询用 `seed_key`、响应体、源端日志 | 误当成 NPU 数据链路故障 |
| 协议版本非 `1` 或主字段/格式表畸形 | 原始返回 JSON 与 `rfork_protocol_version`、两端版本 | 跳过协议或格式表校验 |
| 两端张量名字差集不空 | 两端版本、实际可传张量列表、草稿共享范围 | 忽略差集强行继续读 |
| 条目非严格五元组 | 返回条目的实际结构，核查是否混入早期旧版源实例 | 凭猜补齐形状或数据类型 |
| 数据类型、元素数、单元素字节或昇腾存储格式不一致 | 两端 `dtype`、量化配置、`torch_npu.get_npu_format` 与 `weight_nz_mode` | 见单元素字节相同就强转或忽略格式硬读 |
| 总条数或总字节不等 | 两端条数与总字节，逐项定位差在哪几条 | 只核部分条目就放行 |

若名字差集里冒出运行期临时工作区或派生缓存：主线在 `weight_state.py` 扫描阶段已按属性名拦截 `_RUNTIME_ONLY_TENSOR_NAMES` 三项——`topk_indices_buffer`、`_rope_derived_cos_cache` 与 `_rope_derived_sin_cache`（见[张量布局](rfork-layout.md#本机的工作区不从-a-搬)）。两端同跑当前基线时绝不该看到它们；真看到了，先核对采集侧版本，别把其他真实差异推给排除名单。

**通道 ③ 显存登记、注销与回退显存溢出（OOM）**：这里查的是 NPU [设备显存](device-memory.md)块向传输引擎的登记，不是主机内存的 `mlock` 锁页配额（见[主机内存、大页与 IPC 稳态](host-memory-and-hugepages.md)）：

- **张量范围未被支撑块完整覆盖**：核查张量逻辑范围、NPU 分配器快照与草稿排除块，重点看是否存在部分跨界或布局中途换绑，绝不要把登记范围扩大到整张卡来绕过校验。
- **批量登记失败分两种截然不同的日志**：提示缺少带显存登记对象的批量登记接口，说明元戎数据系统版本不对；若是登记调用抛异常或返回错误码（附带本批段数与返回码），则是登记区间或引擎状态问题。报障务必分开记录真实包版本、错误码与本批逻辑/支撑范围。
- **回滚不完整、批量注销「找不到」或收尾「还没准备好」**：批量注销返回 `kNotFound` 时，代码不会当作整批已清，而是逐个地址单条复核；引擎收尾 `finalize` 仅在返回 `kNotReady` 时继续重试（最多 10 次、9 个 1 秒间隔），其余错误立刻中止。千万别为了降显存读数去手工释放保活列表里的底层存储。
- **回退阶段显存溢出（OOM）**：先区分是「旧模型仍被引用着」还是「默认加载本身就装不下」，同时核查废弃模块编译钩子、MoE / 前向 / RoPE 全局状态恢复和显存注销记录；单看垃圾回收跑了几轮证明不了权重已释放。

**通道 ③ 第 $k$ 批同步直读失败**：首取失败批号、首末权重名、底层返回码、两端数据面传输端点、设备号与网络配置（运行期网卡与超时环境变量见 [CANN Runtime 与任务下发调优](ascend-runtime-and-tuning.md)）。记住：**元数据 HTTP 端口通不代表数据面端点通**，对外公布地址也不会自动覆盖传输引擎自己选出的端点地址。另外由于没有逐字节内容校验，如果「读完了却输出乱码」，必须在同采样参数下对照默认加载的输出排查。

## 还租约收到 400 或 404：别凭直觉把两个码混为一谈

权重读完后，后台线程调用 `/put_seed` 还租约：客户端把 `200` 与 `404` 记为已收回（`RELEASED`），把网络异常、`408`、`429`、`5xx` 记为可重试（`RETRYABLE`，先 3 次快试再转 $\ge 60$ 秒慢试），把 `400` 及其他状态码记为永久拒绝（`REJECTED`）并停止重试（详见[生命周期 · 400 和 404 各说明了什么](rfork-lifecycle.md#400-和-404-各说明了什么)）。已成功加载的模型可以继续推理。可重试错误会推迟挂牌，收到 `200` 或 `404` 后可以补办。永久拒绝才会停止重试并取消本次挂牌。

- **对接仓库示例协调器时，`400` 与租约过期毫无关系**：示例协调器只在请求头缺项、为空、端口/rank 非整数或低于下限（端口 $< 1$、rank $< 0$）时回 `400`（客户端拿租约时已校验过同一套条件且额外要求端口 $\le 65535$）。两端同版且无中间代理篡改请求头时不会出现 `400`；真出现了，先读响应体再查网关代理。
- **对接生产自研协调器时的 `400` 须核实响应体**：历史现场曾有自研协调器对「找不到租约编号」也回 `400`（进而衍生出过期、身份不符、副本分裂、服务重启等候选原因），因此非示例协调器必须以实际响应体和服务端记录为准。
- **示例协调器返回 `404` 有五类常见来源**（单测已在内存 Store 与真实 HTTP 路由层双向验证到期回 `404`、重复还回 `404` 以及 `draining` 排空态仍保留合法活跃租约）：① 租约到期被清理；② 租约编号不存在或源身份不符；③ 同一份租约重复归还；④ 前一次归还已生效但响应超时，客户端 30 秒后重发撞上已删记录；⑤ 协调器重启或多副本状态未互通。

要判断一个 `404` 到底是不是过期引起的，先对齐计时口径：客户端日志里的 `held_elapsed` 从**发出 `/get_seed` 请求前**开始算起，而服务端每次收到成功的 `/renew_seed_lease` 都会重置租约年龄。在**未发生续租重置**且已知服务端实际有效期 $T_{\text{lease}}$（下图及下表以默认 $60\text{ 秒}$ 示意）的前提下：

| 情形（示意数，未续租同口径） | 客户端持有耗时 $t_{\text{held}}$ | 与 $T_{\text{lease}} = 60\text{ 秒}$ 比较 | 可以下什么判断 |
| --- | --- | --- | --- |
| 情形一 | $48.2\text{ 秒}$ | $48.2 < 60$ | 服务端真实持有年龄必然短于 $48.2\text{ 秒}$，**确定排除到期收回**；立刻查前次是否超时重发（看日志是否 `attempt=2/3`）、身份不符或协调器重启/多副本分裂 |
| 情形二 | $75.6\text{ 秒}$ | $75.6 \ge 60$ | 到期收回成为候选之一（若期间续租成功过，须按最后一次续租后的间隔重算），仍须拿 `lease=` 摘要对照协调器服务端记录交叉核实 |

切忌在未核清服务端契约前把 `400` 硬改判成功（会掩盖真实的协议错误或租约状态冲突），也别把 `404` 当成「按时归还」的铁证或强改为死循环重试。

## 卡住了：必须拿到每个线程、每个 rank 的实际位置

日志长时间停住只说明「没有新日志打印」，绝不能直接扣上「死锁」的帽子，先分清三类常见等待：

1. **会话锁范围不同**：后台还租约的网络请求是在**会话锁之外**发出的，不会把启动主线程锁死；真正占会话锁的是目的显存登记与分批同步读取。
2. **主模型刚完，草稿模型接力**：开启投机解码时，主模型返回后紧接着才开始加载草稿模型，看起来像「停了一阵」。
3. **跨卡同步或集合通信等待**：其余卡卡在 [CANN 与 HCCL](cann-hccl.md) 集合通信或 NPU 流同步（见 [CANN Runtime 与任务下发调优](ascend-runtime-and-tuning.md)）时，本卡不会打出新的 RFork 警告。

同时记住：单次 HTTP 超时 `10` 秒、快试 `3` 次**不等于** `30` 秒必然退出——重试之间还有 `30` 秒等待，暂态错误还会转入 $\ge 60$ 秒慢速重试（详见[配置 · 超时、重试间隔和租约有效期](rfork-config.md#超时重试间隔和租约有效期是三个量)）。遇到卡住先抓线程栈、每张卡的最后里程碑、CPU / NPU 利用率与底层读是否仍在推进，再下判断。

## 多卡与主草双会话怎样串起日志

多卡并发且开启投机解码时，每张卡的主模型和草稿模型各自维护独立会话、`seed_key` 和租约。可以用以下三个条件关联日志。

- **按「`global_rank` + 主/草稿角色 + `lease=` 摘要」三元组过滤日志**：切忌把不同卡、不同角色的日志混读。
- **认清默认 `INFO` 级别的静默盲区**：加载汇总、未命中汇总（`loading locally`）、绑定 `seed_key` 与 `weight transfer completed` 都只在 `tp_rank == 0` 的卡上打 `INFO`，同组其余卡及协调器 `404` 全在 `DEBUG`。排查全集群覆盖率或某张非 0 号卡异常时，务必设置 `VLLM_LOGGING_LEVEL=DEBUG`（排完恢复 `INFO`，避免海量分批日志刷屏）。
- **两套会话批数与租约分开核对**：若需对照历史双机 16 卡 `GLM-5.3-Flash`（32 套会话/租约、`tp_rank == 0` 仅落 `rank 0` 与 `rank 8`、主模型 21 批下界与 60 秒固定租约读速测算）的完整排错示例，见 [GLM-5.3-Flash 分册六：双机 16 卡 RFork 同构扩容推演与两本账](glm-5-3-flash-ascend-runtime.md#双机-16-卡-rfork-同构扩容推演与两本账)。

**提交诊断报告推荐六步结构**：① 明确代码版本与未核对边界；② 引用带时间戳、卡号与原句的已证实事实；③ 定界失败阶段与影响面（模型加载、租约状态、挂新源、清理各自状态）；④ 按证据强弱列出候选原因并标明「推断」；⑤ 给出下一步区分实验（结果 A / B 各排除什么）；⑥ 原因坐实后再给修补与验收清单（复现、回退、输出一致性与资源清理）。

## 从故障信号判断下一步检查项

遇到 RFork 报错、未命中或疑似假成功时，先按此表排雷，并可结合[推理排障总纲](inference-troubleshooting.md)按时间线反查首错卡、用[推理工作台](#/tools)交叉核对两端配置：

| 常见误解或踩坑点 | 底层真实机制与风险 | 推荐处理动作 |
| --- | --- | --- |
| 「最后那句 `transfer failed.` 就是根因」 | 借后拉清单、五门核清单、分批读三步失败都汇成同一句 `transfer failed.`；借前登记失败写 `destination registration failed.`（守卫挡回甚至无前置 `ERROR`）；配置错和 Engram 中止直接退出不打汇总 | 按同一 `global_rank` 和主/草稿角色倒查汇总前的第一条具体 `ERROR` |
| 「看到 `loading locally` 就是正常首次冷启动」 | 协调器报错、响应头或可选 `LEASE_TTL_SEC` 非法、续租线程启动失败、会话守卫挡回都会折算进 `loading locally` | 往前查同卡是否有 `planner seed acquisition failed` warning 或会话 `ERROR`，必要时开 `DEBUG` |
| 「协调器回 `400` 说明租约过期了」 | 示例协调器中 `400` 仅来自请求头解析错误（缺头/非整数/越界）；租约到期或重复归还统一回 `404` | 读脱敏截录的响应体；若对接自研协调器，对照其真实接口契约核实 |
| 「归还收到 `404` 说明按时还上了」 | 客户端把 `404` 记为 `RELEASED` 时已明注 `404 means absent, not verified timely release` | 用 `held_elapsed` 对比未续租口径下的租约 TTL 区分未到期误删与超时回收 |
| 「还租约失败等于模型加载失败或把进程锁死」 | 权重早已读完，归还网络请求在会话锁外执行；被拒（`REJECTED`）只取消挂新源，模型照常推理 | 先查模型是否已交回与 API 是否就绪，勿因归还警告误判服务不可用 |
| 「数据读完了权重就一定对，或日志不动就是死锁」 | 源码无逐字节内容校验和；日志静默可能是草稿接力加载、其他卡卡在 HCCL 或流同步 | 输出异常时同参数对照默认加载；卡住时先抓线程栈、逐卡进度与 NPU 活动 |

## 对照源码

### 怎么开

排错无需额外 RFork 开关，关键是把日志级别与协调器参数对齐：RFork 复用 vLLM 日志器，由环境变量 `VLLM_LOGGING_LEVEL`（默认 `INFO`）控制。加载汇总、未命中汇总、绑定 `seed_key` 与 `weight transfer completed` 仅在 `tp_rank == 0` 打 `INFO`（其余卡打 `DEBUG`），布局准备与协调器 404 全程 `DEBUG`；排查非 0 号卡须设 `VLLM_LOGGING_LEVEL=DEBUG`，排完调回 `INFO` 以防每批一条的调试日志刷屏。示例协调器 `--lease-ttl-sec` 与 `--heartbeat-ttl-sec` 默认均为 `60` 秒；还租约默认快速阶段 `3` 次（后两次间隔 `30` 秒，单次超时 `10` 秒，暂态错超限转 $\ge 60$ 秒慢试）。

### 会报什么错

- **六类出口关键日志**：
  - 绕过与硬中止：`RFork transfer is disabled when %s is enabled; using the default model loader.`（warning）；`RForkConfigurationError` 与 Engram `_RForkLoadAborted` 直接中止启动不打汇总。
  - 借前登记失败：`register_destination` 返回 `False` 抛 `RuntimeError("destination registration failed.")`，常见前置错误含 `RFork requires the YuanRong TransferEngine, MemoryRegistration, and ErrorCode APIs.`、`YuanRong TransferEngine initialize(...) failed`、`is not fully covered by a registration block`、`batch_register_memory_ex support`、`registration rollback is incomplete`。
  - 借源未命中：`RFork planner has no available seed for seed_key=%s`（`DEBUG`）、`RFork planner seed acquisition failed: %s`（warning）、`RFork seed acquisition requires registered buffers; state=%s`（`ERROR`）、`RFork could not start the lease renewal worker.`（exception），统一汇入 `RFork %s seed acquisition was unsuccessful; loading locally.`（`tp_rank == 0` `INFO`）。
  - 借后三步共用 `transfer failed.`：拉清单报 `RFork seed metadata request returned status=%s` / `failed for ...`；五门校验报 `RFork manifest names differ`、`Invalid weight info`、`Weight info/dtype/storage format mismatch`、`manifest count/bytes differ`；直读报 `Failed to transfer weights chunk %d/%d, first: %s, last: %s, ret=%s`。
  - 回退汇总与安全双门：`RFork transfer failed: %s, clean up and fall back to default loader`（warning）；双门未过抛 `RFork fallback aborted because seed service or registered memory cleanup failed; ...`；注销逐地址补查报 `batch_unregister_memory left %d regions registered after a not-found result.`，收尾报 `TransferEngine finalize failed on attempt %d/%d`。
  - 还租约与挂源：`RFork lease release acknowledged: lease=%s status=%s (404 means absent, not verified timely release)`、`RFork lease release rejected: ...`、`RFork lease release outcome: lease=%s attempt=%d/%d result=%s held_elapsed=%.3fs`、`RFork lease release stopped: ... worker will not advertise a seed. Model loading/inference may continue.`、`RFork seed promotion is deferred until the source seed lease is released`。日志 `lease=` 取 `USER_ID` SHA-256 前 12 位，响应体中的 `USER_ID` 脱敏为 `<lease-id>` 并截断至 256 字符。

### 源码位置

下表行号锚定于社区上游 `vllm-ascend@9228f19e` 与 `vllm@c410543d`（`main` 逐行核验归档快照）；当前 `main` 基线为 `vllm-ascend@d9945916` 与配套 `vllm@65ada0c4`：

| 入口 | 对应职责 |
| --- | --- |
| `rfork/rfork_loader.py#L111-L204`、`#L641-L957` 与 `safety.py#L9-L21` | 可变权重绕过、配置中止、Engram 协调中止、未命中、回退汇总与双门拦停 |
| `rfork/session.py#L115-L864` | 预登记、借源、续租、传输三段日志、锁外后台还租约、延期发布、心跳与回退准备 |
| `rfork/planner_client.py#L137-L287` | `/get_seed`、`/put_seed`、`/renew_seed_lease` 状态码分流与日志脱敏 |
| `rfork/seed_client.py#L24-L110` 与 `manifest.py#L87-L214` | URL 校验、协议版本 `1` 元数据拉取与五门清单校验 |
| `rfork/transfer_backend.py#L227-L876` | 引擎初始化、Ex 登记与回滚、`kNotFound` 逐地址注销、`finalize` 与分批同步直读 |
| `weight_state.py#L311-L485` | `_RUNTIME_ONLY_TENSOR_NAMES` 3 项运行期排除名单与容器同名冲突检测 |
| `examples/rfork/rfork_planner.py#L254-L567` 与 `test_rfork_planner.py#L44-L279` | 示例协调器 400（请求头）vs 404（过期/不存在/重复还）与 `draining`（409）单测 |
| `vllm@c410543d:vllm/envs.py#L912` | `VLLM_LOGGING_LEVEL` 默认 `INFO` 定义 |

**来源与结论对应：**

- 上游 RFork 官方指南（排错边界、角色与架构）及合入演进 PR `#12995`、`#15439`、`#16734` [S1][S2][S3][S4]。
- 绕过守卫、配置硬中止、Engram 协调中止、回退汇总与双门安全拦截 [C5][C6][C7]。
- 会话状态守卫、锁外后台归还、`held_elapsed` 计时起点、快慢重试、延期挂源与脱敏分类 [C8][C9]。
- 元数据拉取报错、五门清单拒绝点、Ex 登记/回滚/逐地址注销/`finalize` 与分批直读报错 [C10][C11][C12]。
- 运行期 3 项临时张量排除名单与容器同名键冲突检测 [C13]。
- 示例协调器 `400` / `404` / `409 draining` 实现与 Store/HTTP 双层单测 [C14][C15]；`VLLM_LOGGING_LEVEL` 默认值 [C16]。
- `48.2s < 60s` 与 `75.6s ≥ 60s` 计时判据及 `DEBUG` 日志量提示为基于源码计时的教学推导 [D]；登记未覆盖、回退 OOM、数据端点隔离与卡住线程定位属基于源码的排障推断 [I]。

**待核：**

- 生产环境自研协调器的真实 `400` / `404` 语义与续租支持度，须对照现场接口文档或响应体核实。
- 登记范围未覆盖、回退阶段 OOM、元数据端口通而数据面不通以及「卡住」现场的真实线程栈与设备活动采样，须由实机事故日志补齐。
