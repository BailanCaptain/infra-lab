---
id: rfork
title: RFork：权重远端复用机制与排错总览
type: feature
summary: >-
  弹性扩容新起 NPU 实例时，与其让每张卡再花几分钟从共享硬盘重读几百 GiB 权重，不如经高速网络直接从邻居实例的高带宽显存里按地址把现成字节抄过来（RFork）。本页用大白话讲清源实例（Seed）、防误删租约窗口（Lease）、五门校验与四种「成功」假象，是社区上游 main（d9945916，逐行核验归档快照 9228f19e）RFork 专题入口。
aliases:
  - RFork
  - R-Fork
  - Tensor Remote Fork
  - Tensor R-Fork
  - RFork 工作版
  - rfork_loader
  - 权重快载
  - P2P 权重借用
  - seed 实例
  - consumer 实例
  - YuanRong TransferEngine
chapters: []
order: 10
sources:
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L1-L260'
  - 'https://github.com/vllm-project/vllm-ascend/pull/12995'
  - 'https://github.com/vllm-project/vllm-ascend/pull/15439'
  - 'https://github.com/vllm-project/vllm-ascend/pull/16734'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L747-L957'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/safety.py#L9-L21'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/identity.py#L229-L349'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L115-L559'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/planner_client.py#L137-L287'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/manifest.py#L87-L214'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L38-L165'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L783-L876'
  - 'vllm-ascend@9228f19e:examples/rfork/rfork_planner.py#L207-L288'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/types.py#L14-L81'
verified:
  - main
evidence: C
relations:
  - to: npu-worker-lifecycle
    kind: builds-on
    note: RFork 在 Worker 加载模型时运行，推理请求开始前就要把权重准备好
  - to: device-memory
    kind: builds-on
    note: RFork 通过内存登记把权重字节直接跨卡读进接收方 HBM 显存，须先分清设备显存分配块、存储保活与主机内存的边界
  - to: cann-hccl
    kind: builds-on
    note: >-
      与推理期通过 HCCL 做集合通信不同，RFork 启动期借 YuanRong
      传输引擎（HIXL/RDMA）完成点对点权重直读，两者共用底层昇腾互联与网卡拓扑
  - to: cluster-infrastructure-and-storage
    kind: builds-on
    note: 承接集群共享存储惊群瓶颈与参数面 RDMA 网络底座，说明 RFork 为何在弹性扩容时以跨卡直读绕开磁盘与 NAS 出口
  - to: ascend-model-onboarding
    kind: builds-on
    note: 新模型上线默认走磁盘加载并经受昇腾量化与权重排布约束，RFork 在同构扩容时替换其中的权重读取阶段
contradicts: []
legacyAnchors:
  放到-glm-双机再起一个同构实例每张卡借多少: 上线与排错边界核对
  同构多机扩容时主模型与草稿各读多少: 上线与排错边界核对
  谁向谁借16-个-worker-各借各的主模型和草稿模型各一套: 上线与排错边界核对
  每张卡读多少读的字节和常驻的权重是两本账: 上线与排错边界核对
  w8a8-为什么省不掉后处理: 为什么要借代价又在哪
  这套部署现在能不能受益: 上线与排错边界核对
  常见误解: 上线与排错边界核对
  生产边界与防坑速查表: 上线与排错边界核对
updated: '2026-12-03'
---

## 邻居显存里已经有现成权重，新实例为什么还要从硬盘重读

先想一个线上弹性扩容时每天都会碰到的真实场面：你的集群里已经有一台实例 A 在稳定服务流量，几十甚至几百 GiB 的大模型权重早就安安稳稳躺在它每张昇腾 NPU 的高带宽显存（HBM）里。这时晚高峰流量突然冲上来，运维平台要紧急再起一个一模一样的实例 B 来分担压力。

如果走默认加载路径，新实例 B 得把实例 A 当初吃过的苦一模一样再吃一遍：每张卡的进程都去共享硬盘或网络文件存储（NAS）里找权重检查点（checkpoint）文件，把几百 GiB 数据读进主机内存，按参数名挑出本卡那一份切好，再通过 PCIe（主机外设互联总线）慢吞吞拷进 NPU 显存，最后还要跑一遍昇腾专用的格式转换和转置。如果高峰期一口气拉起 10 个新实例，几十台机器同时冲向同一套共享存储，把磁盘带宽堵得水泄不通，光等模型装完就得耗掉好几分钟（存储惊群瓶颈见[大规模推理集群基础设施](cluster-infrastructure-and-storage.md)，标准上线流程见[新模型上线速查](ascend-model-onboarding.md)，启动全过程见[Worker 生命周期](npu-worker-lifecycle.md)）。

站在白板前想一秒，你会立刻冒出一个最朴素的念头：**邻居实例 A 的 NPU 显存里本来就躺着一份热乎的、已经切分并排好版的权重，新实例 B 为什么还要从头啃硬盘？能不能直接借高速网络，把 A 显存里的权重字节按地址原样抄进 B 的显存里？**

这就是 **RFork（Tensor Remote Fork，远端张量克隆）** 要干的事。它把「读共享磁盘 → 拆文件 → 主机拷显存」换成了一次点对点的跨卡显存直读。不过，真要在生产集群里这么「跨卡抄作业」，你得立刻解决两个最要命的实际麻烦：

1. **怎么保证抄来的那份字节跟自己要的一模一样？** 如果 A 跑的是 4 卡切分、B 跑的是 8 卡切分，或者量化方式不一样，按地址硬抄进来只会算出一堆乱码。所以集群外要放一个小调度员——**协调器（Planner）**，手里攥着一本名册，记着哪些正在服务的**提供权重的源实例（Seed，即 A）**愿意借出权重。新来的**接收方实例（Receiver / Consumer，即 B）**带着自己的「身份配对键」（打包了模型配置指纹、张量结构摘要和本卡分片编号）去问协调器，只有两边逐字对得上，协调器才把 A 介绍给 B。
2. **B 正抄到一半，源实例 A 突然缩容下线或者释放显存怎么办？** 跨卡直读是按裸内存地址读的，源头地址要是中途失效，B 轻则报错重来、重则读到脏数据。所以协调器在牵线时，会同时发出一张有时效的**防误删租约窗口（Lease，租约）**，在状态表里写明「源实例 A 这张卡的权重此刻正被人读着」；读得久就周期续租，读完了再把租约还回去。在这段租约窗口里，源实例必须保活已登记的显存地址不动。

把这几个角色摆到同一张图里，整件事一眼就能看透：

```wiki-diagram
file: rfork-plate-seed-borrow
```

要格外注意边界：**RFork 借来的只是权重字节本身，不是复制进程，也不是让 A 和 B 共用同一块显存。** 新实例 B 照样有自己独立的模型对象、独立的显存空间，等它自己接流量后，对话过程产生的键值缓存（[KV Cache](kv-cache.md)）也和 A 井水不犯河水。而且等 B 抄完权重、还掉租约，它自己也能去协调器那里挂牌登记成新的源实例，接着把权重借给后面扩容的实例 C、D。

把「经高速网络从源实例直读」和「借不到或出错时退回共享硬盘」这两条路线摊开对比，边界非常清晰：

```wiki-diagram
file: rfork-two-paths
```

## 为什么要借，代价又在哪

默认启动慢，主要慢在「搬文件」：找文件、从共享存储读进主机内存、按名字对上每个参数并切出本卡分片、再从主机拷进 NPU 显存。模型越大、并发扩容的实例越多，这一段就越卡。RFork 用高速卡间网络（机内昇腾高速互联或跨机无损以太网远程直读）把字节直接从 A 的显存拉进 B 的显存，彻底绕开了磁盘 IO 和文件解析。

但 RFork **不是零成本的魔法按钮**——它省下的仅仅是「权重字节从哪来」这一段。下面四项开销不仅省不掉，有些场景反而会多付出成本：

| 开销项 | 到底省不省、为什么 |
| --- | --- |
| 搭空模型与布局后处理 | **省不掉。** B 必须先在本卡搭出一个空的模型骨架；如果模型开了量化（例如 8 位整数量化 W8A8）、权重分形排布开关 `weight_nz_mode = 2` 或硬件要求昇腾分形排布（[张量布局](tensor-layout.md)），A 显存里的权重早就被转置、重排成了推理态（后处理还会派生出像 32 位单精度浮点 FP32 缩放系数这类原始权重文件里根本没有的新张量）。为了能按字节原样对拷，B 必须在借权重前先对空参数跑一遍 `process_weights_after_loading`，并等 NPU 异步格式转换全部落盘（`torch.npu.synchronize()`），把空位的形状、类型和存储格式捏成和 A 一模一样（细则见[张量布局](rfork-layout.md#先看-b-要不要转布局)）。 |
| 身份必须严格一致 | 配对键会锁死模型版本、并行切法、精度、量化与布局描述，但**不会去逐字节校验磁盘文件内容**。如果运维在同一个路径下悄悄替换了同形状的新权重文件，必须由部署方通过版本或策略名区分，否则仍会被当成同一身份。 |
| 首次冷启动反而多做工 | 集群里如果还没有同身份的源实例（比如第一个启动的实例），RFork 依然会先搭空模型、准备布局、登记显存，然后才去问协调器并扑空；回退到默认加载后会重新走一遍建模型和读盘，实际耗时反而可能比直接默认加载更长。收益只出现在**已有热源实例时的扩容或重启**。 |
| 多两项外部基础设施 | 集群里必须额外维护协调器服务（Planner），且每台机器都得装好提供底层卡间直读能力的**元戎数据系统（YuanRong TransferEngine）**。 |

所以「读成功了」不等于「上线一定更快」：到底值不值，取决于你原来的共享存储有多慢、卡间网络带宽有多高、模型后处理要花几秒，必须在同套集群上实测对比两种加载的端到端耗时（测法见[配置与部署](rfork-config.md)）。

最后再划清一条时间线：**RFork 只活在启动加载权重那一小段时间里，那时候还没进来任何用户请求。** 一旦加载完成，后续的分词、调度、逐层前向和采样，和从硬盘读出来的实例没有任何区别；RFork 也不负责给请求挑机器，更不会把 A 正在算的对话迁移到 B。因此，一次加载要搬多少字节只取决于模型权重和切分方式，跟以后用户发的提示词有多长毫无关系。

## 借一次权重，B 的每个 Worker 走哪几步

把视角拉近到新实例 B 的某一张 NPU 卡（每张卡对应一个独立的 Worker 工作进程）。在集群里，借权重从来不是「整台机器打包一锅端」，而是**一张卡对一张卡各自独立去借**。下面这张全景图把单张卡的主干流程、读完后的「双线解耦」以及失败时的「双门回退」一次画全：

```wiki-diagram
file: rfork-fig-route-and-fallback
```

顺着图里的编号，单张卡借一次权重会按因果顺序走完八步（每步的底层细则点末尾链接深入）：

1. **先查「权重会不会在跑的过程中乱动」。** RFork 要求源实例的显存地址稳如磐石。如果开启了[睡眠模式](sleep-mode.md)（休眠释放显存）、在线权重热更新（`weight_transfer_config`）或动态专家负载均衡（EPLB，运行期会搬动混合专家 MoE 权重），权重地址随时会变，加载器会直接告警并改走默认读盘。都没开，才把协议版本、模型地址、部署策略名、版本、量化摘要、模型架构、位置编码（RoPE）、有效 `kv_role` 与 `mix_placement` 打包算成**配置兼容性指纹**，并记下本卡的张量/流水线/专家并行编号（TP / PP / EP rank）、跨数据并行（DP）切分时的 `sharded_dp_rank` 以及主模型/草稿模型角色。→ [身份匹配](rfork-identity.md)
2. **先在本地把空架子搭好、把布局捏齐。** 在本卡显存里建出空模型；若是 DeepSeek 多词元预测（MTP）或 DSpark 草稿模型，会在此按 checkpoint 名字清单恢复权重归属标记；若启用 Engram 外挂宿主表，由全局协调器对齐各卡并把宿主侧表先装好。如果这是一个投机解码的草稿模型，而且它所有需要传输的权重都已经和刚才加载好的主模型共享底层显存，这一步就能直接交卷返回（日志记为 `source=shared_target`）。需要转布局的模型则先对空参数跑完后处理，并等待 NPU 异步格式转换全部完成。→ [启动路径](rfork-startup.md)、[张量布局](rfork-layout.md)
3. **先把空显存登记给传输引擎，再算出结构摘要绑定配对键。** 为什么偏要先登记显存、再去问协调器借租约？因为把几百上千个张量登记给底层传输引擎往往要花好几秒；如果先借了租约再慢慢登记，宝贵的租约有效期全白白耗在本地准备上了。先登记完，顺手把已登记张量的稳定编号、形状、数据类型和昇腾 NPU 存储格式算成**结构摘要**，再和第 1 步的配置指纹、分片编号拼出最终的 `seed_key`。→ [传输](rfork-transfer.md)
4. **带着 `seed_key` 找协调器借源实例和防误删租约。** 协调器按 `seed_key` 匹配出同身份源实例 A 的 IP、端口和租约编号；如果协调器响应里带了有效期字段 `LEASE_TTL_SEC`，客户端会自动起一个后台线程定期续租，防止大权重读得久导致中途过期。要是集群里压根没有同身份源实例，直接进入下文的回退清理。
5. **找源实例 A 的 HTTP 接口要一张「张量体检清单」。** B 访问 A 上监听的本地元数据服务，拿到传输引擎端点地址、协议版本、每个权重的五元组（显存地址、元素数、单元素字节数、形状、数据类型）以及每个张量的 NPU 存储格式。
6. **过五道铁门核清单，差一个字节都不开读。** 扣除已验证的共享跳过项后，B 逐项验收：① 两边张量名字集合完全一致；② 每个张量的元素总数（`numel`）、单元素字节数（`element_size`）与数据类型（`dtype`）完全一致，且形状一致或可在不拷贝数据的前提下经 `view` 无拷贝重塑为源端形状（详见[传输与内存](rfork-transfer.md#第三步第一个字节写进来之前整份清单要过五道门)）；③ 每个张量的昇腾 NPU 存储格式完全一致；④ 张量总条数一致；⑤ 总字节数一致。五道门全过，才发起第一个字节的直读。
7. **切段装批，逐批同步直读。** 每个张量按 `numel × element_size` 计算字节数，按硬编码上限切段装批后，一批同步读完再读下一批。
8. **双线解耦：主线程立刻交回模型，后台线程慢慢还租约、挂新源。** 字节读完的瞬间，续租线程立刻停止，但启动主线程**绝不干等归还租约的网络往返**——它直接做完读后收尾（例如处理态路径刷新平坦化量化 FlatQuant 的宿主标量）、把模型切到 `eval()` 推理模式、记录最终布局摘要，尝试触发源发布后就立刻把模型交回上层继续建 KV Cache 和接流量。与此同时，后台线程异步调用 `/put_seed` 还租约：如果还租约已经确认，就当场启动 B 自己的源实例服务和心跳；还没确认就把发布标成**延期（`DEFERRED`）**，等后台重试确认还上后再自动补办。→ [租约与生命周期](rfork-lifecycle.md)

**为什么失败回退前要卡一道「严格双门」？** 假如借不到源实例或者读到一半网络断了，B 必须退回默认路径从磁盘重读。可此时 B 的显存里已经躺着刚才搭好的空模型和向传输引擎登记过的内存块——如果旧服务没停干净或者旧登记没注销成功，就直接让默认加载器再分配一份完整模型，整张卡就会被两份权重瞬间撑爆显存（OOM）。所以加载器在回退前会最多做两轮清理（停源服务、还租约、注销显存、恢复进程全局状态），并且要求清理结果**必须同时满足 `service_stopped && memory_reset`（服务已停且显存已注销）**才放行默认加载；只要有一项清理失败，加载器宁可保活旧存储持有者并直接报错中止启动，也绝不冒险在卡上再塞第二份模型。至于「租约一时半会儿没还上」本身并不挡回退，留给后台线程继续重试即可。

第 7 步的**装批规则**很值得手算一遍：底层传输引擎有两个写死在代码里的硬上限——单段与单批都不超过 $1\text{ GiB}$，且单批最多装 $512$ 段。先把超过 $1\text{ GiB}$ 的大张量切成不超过 $1\text{ GiB}$ 的段，再按清单顺序往当前批里塞，只要下一段塞进来会超过 $1\text{ GiB}$ 或者段数达到 $512$，就封批另起下一批。拿四个示意张量（`1.5`、`0.3`、`0.6`、`0.2 GiB`）演一遍：先把 `1.5 GiB` 拆成 $1.0 + 0.5\text{ GiB}$，共 $5$ 段：

| 批次（示意数） | 装入的段 | 本批字节数 | 封批原因 |
| --- | --- | --- | --- |
| 第 1 批 | $1.0\text{ GiB}$ | $1.0\text{ GiB}$ | 再装 $0.5\text{ GiB}$ 会超过 $1\text{ GiB}$ |
| 第 2 批 | $0.5 + 0.3\text{ GiB}$ | $0.8\text{ GiB}$ | 再装 $0.6\text{ GiB}$ 会超过 $1\text{ GiB}$ |
| 第 3 批 | $0.6 + 0.2\text{ GiB}$ | $0.8\text{ GiB}$ | 清单结束 |

$$1.0 + 0.8 + 0.8 = 2.6\text{ GiB（共 3 批）}$$

换个顺序，把同样四个张量排成 `1.5`、`0.6`、`0.3`、`0.2 GiB`，就会装成 `1.0 | 0.5 | 0.6 + 0.3 | 0.2`，变成 $4$ 批。所以「总字节 $\div 1\text{ GiB}$ 向上取整」只是批数的下限——例如 $6$ 亿个 BF16 参数（每个 $2$ 字节，共 $1.2\text{ GB} \approx 1.12\text{ GiB}$）至少要 $2$ 批，实际批数还得看张量切分与顺序。小张量极多时还会撞上 $512$ 段上限：$600$ 个 $1\text{ MiB}$ 的张量合计才 $600\text{ MiB}$，依然要拆成 $512$ 段和 $88$ 段两批。注意这里的「批」只是权重传输的分批，和 [KV Cache](kv-cache.md) 按 token 切分的显存块没有任何关系。

## 三条通道：协调、清单、字节各走各的

把上面八步按网络流量拆开，你会发现新实例 B 其实在跟三条完全独立的通道打交道。线上真出了故障，第一步永远是分清问题卡在哪一条通道上：

```wiki-diagram
file: rfork-architecture
```

| 通道 | 走的是什么信息 | 谁在两端负责 | 出错时第一眼查什么 |
| --- | --- | --- | --- |
| ① 协调器（Planner）控制面 | 找谁借、发租约、续租、还租约、源实例登记与心跳 | A/B 两侧的协调客户端与外部协调器 | `seed_key` 一致性、HTTP 状态码、租约记录 |
| ② 源实例 HTTP 元数据面 | 底层传输端点地址，每个张量的名字、显存地址、形状、数据类型与 NPU 格式 | A 的本地元数据服务、B 的元数据客户端 | 返回体结构、地址是否可达、五门清单核对哪一门挂了 |
| ③ 权重字节直读数据面 | NPU 显存里实打实的权重字节 | 传输后端调用元戎传输库（`yr.datasystem`） | 显存登记结果、字节越界与否、高速传输后端（HIXL/RDMA）报错 |

一定要记住这条黄金排查铁律：**通道 ① 的协调器和通道 ② 的 HTTP 接口，一个权重字节都不搬！** 它们只负责牵线和递地址清单，真正把几十 GiB 权重搬过来的是通道 ③ 的点对点显存直读。所以运维同学看到「HTTP 接口全通了、curl 返回 200」，最多证明前两条控制面没问题，真正搬数据的第三条高速通道还没有验过。

## 「成功」至少有四种，不能压成一个开关

线上排查 RFork 时，运维最容易踩进「假成功」陷阱：日志里明明打出了 `completed`、`acknowledged` 或 `started`，结果一查集群发现新实例根本没进源池，或者推理接口还没就绪。原因在于，RFork 把模型上线和租约善后拆成了几件在不同时刻完成的独立动作，日志里至少有**四种截然不同的「成功」**，彼此绝不能混为一谈：

| 日志里看到的「成功」 | 它真正证明了什么 | 它还**没有**证明什么 |
| --- | --- | --- |
| 权重直读完成（`weight transfer completed`） | 这一次清单里列出的所有分批读取调用都返回了成功 | 读后收尾已完成、推理服务已就绪、或者输出精度无误 |
| 加载器把模型交回上层 | 这张卡的模型已经走完加载路径并进入 `eval()` 推理模式 | 整台服务的 HTTP API 已开始接流量、或者 B 自己已经能当源实例对外借权重 |
| 租约归还被确认（`lease release acknowledged`） | 协调器对归还请求回了 `200`（找到并收回），或回了 `404`（示例协调器查不到匹配租约，也可能是编号存在而源身份不符） | 整段传输期间租约一直没过期；尤其是收到 `404` 时，连「是按时还上的」都证明不了——仅凭状态码不能确认是否过期 |
| 本地源服务已启动（`seed service started`） | B 自己的本地元数据 HTTP 服务开始监听，并拉起了心跳线程 | 首次 `/add_seed` 登记已被协调器接受（若首次上报遇暂态网络错，同样会先打这条 `DEBUG` 启动日志，紧接着打一条 `advertisement is pending` 警告）；更不代表 B 已经进入可分配候选池 |

记住背后的异步机制，就再也不会被这些日志骗到：字节读完后，归还租约交给后台线程去做，启动主线程不等网络往返就直接交回模型；只要归还还没拿到确认，「B 成为新源」就会先记成**延期（`DEFERRED`）**。后台线程默认先做 **3 次快速尝试**（第 1 次立刻发出，后 2 次各隔 30 秒）；遇到 `408`、`429`、`5xx` 或网络抖动这类暂态错超 3 次后，自动降频成**至少间隔 60 秒的慢速重试**，一旦确认还上就立刻补办源服务和登记。只有协调器明确永久拒绝（例如返回 `400`）或后台线程起不来时，才彻底放弃当源——即便如此，**B 已经装好的模型绝不会被扔掉，它照常对外服务推理请求，只是不向外借权重而已。**

## 同一个词分属不同层：软件栈、角色与编号

刚接触 RFork 时，很多困惑其实源于把不同软件层的词混在了一起：**一个源实例（Seed）指的是一张卡的进程，而不是整个集群；一个显存地址不等于张量的身份；一张租约（Lease）是协调器里的登记凭证，而不是硬件层的内存锁。**

先按职责把底层软件栈分成四层，排错报版本时务必逐层分开写：

- **昇腾 NPU 与高带宽显存（HBM）**：真正存放和计算权重张量的硬件加速卡。
- **昇腾异构计算架构（CANN）**：推理期的卡间集合通信走 [CANN 与 HCCL](cann-hccl.md)；而 RFork 启动期走的是底层高速传输通道（例如昇腾 **HIXL** 传输后端自动选用机内高速互联或跨机无损以太网 **RoCE / RDMA** 远程内存直读）。
- **PyTorch 与 `torch_npu`**：向上提供张量、参数与模型模块对象，并把 PyTorch 接到昇腾 NPU 上。
- **元戎数据系统（YuanRong，Python 包名 `yr.datasystem`）**：RFork 本身并不自己写底层网络传输协议，它的传输引擎、显存登记与错误码全部直接从 `yr.datasystem` 导入，导不到会在初始化直接抛 `ImportError`；且元戎只负责启动期搬权重，完全不参与推理期逐 token 计算。

再理清三个高频易混词：

- **同步 vs 异步要带着对象看**：同一条启动流程里，分批直读权重是**同步**的（函数返回就说明这批字节已经落进本地显存）；归还租约是**异步**的（主线程只把活甩给后台线程就继续往下走）。两件事的「完成时刻」天然错开。
- **同一个 Worker 会先后扮演两个角色**：刚启动时它是接收方（Receiver），等模型就绪、租约还清后，它自己又挂牌成为源实例（Seed）——角色变了，但显存里自始至终都是同一份模型权重。
- **不是所有并行编号都写进 `seed_key`**：全局卡号（`global_rank`）不进入配对键；数据并行编号（DP rank）也只在跨 DP 组权重内容确实不同（开启细粒度 TP 且 `size > 1`，或多 DP 专家并行 MoE）时才写入 `sharded_dp_rank`。此外，稀疏注意力（SFA）里经后处理派生出的 `W_UV`（Value 上投影权重）与 `W_UK_T`（Key 上投影转置权重）属于静态推理权重而非单条请求的动态 KV Cache，必须完整收进清单传输（原因见[张量布局](rfork-layout.md)）。

## 排错先问三件事：哪个版本、哪个阶段、哪个 rank

线上拉群排错时，别只截最后一行 `transfer failed`，先对齐这三个坐标（也可配合[RFork 排障](rfork-troubleshooting.md)和[推理工作台](#/tools)交叉核对）：

1. **哪个版本**：本专题遵循全站三级基线契约的显式例外 A，以社区上游 `vllm-ascend` `main`（当前基线 `d9945916`，逐行核验沿用归档快照 `9228f19e`）为主基线，完整覆盖 `v0.30.0` / `v0.32.0rc` / `v0.34.0` / `main` 四版本窗口（逐项差异见文末[版本差异](#版本差异)）。注意 `v0.30.0+` 与 `v0.30.0` 之前的早期旧版（旧 6 文件架构）互不兼容，切勿混池；`v0.34.0`（`4fdaeb39`）与 `main` 均已将张量 BFS 枚举抽入与 NetLoader、BigTensorLoader 共用的 `weight_state.py`，`main@d9945916` 另增补了 MLA 派生权重 `W_UV`/`W_UK_T` 的稠密化处理（`rfork_loader.py#L604-L619`）。
2. **哪个阶段**：同一句「传输失败」可能死在显存登记、拉取 HTTP 元数据、五门校验，也可能真死在字节直读。务必保留**第一次 RFork 告警之前的完整日志上下文**，附带提交号、主/草稿角色、两端配置与协调器返回码。
3. **哪个 rank**：借权重是逐卡、逐会话独立进行的。一张卡上如果开了投机解码，还会拆成主模型（槽位 0）和草稿模型（槽位 1）两套完全独立的会话、端口与租约，看日志必须先核清 `global_rank` 和主/草稿角色。

如果涉及历史双机 16 卡 `GLM-5.3-Flash`（TP8 / DP2 / EP16、W8A8、3 步 MTP）的 32 张租约、读取量与常驻权重对比以及草稿词表保活推演，已完整归档至 [GLM-5.3-Flash 分册六：双机 16 卡 RFork 同构扩容推演](glm-5-3-flash-ascend-runtime.md#双机-16-卡-rfork-同构扩容推演与两本账)。具体排错步骤请直奔[报错排查](rfork-troubleshooting.md)。

## 这一章其余各页回答什么

| 阅读顺序 | 这一篇帮你解决什么问题 |
| --- | --- |
| 1. 术语与分层 | `seed`、`rank`、`layout`、`storage`、内存登记（MR）、`manifest`、`lease` 分别落在哪一层：见本页[上一节](#同一个词分属不同层软件栈角色与编号)与词表 |
| 2. [启动路径](rfork-startup.md) | 从选中 `--load-format rfork` 到交回模型，先做哪步、何时预登记与借租约 |
| 3. [身份匹配](rfork-identity.md) | 为什么集群里明明有实例却配不到源，怎样防止抄错分片 |
| 4. [张量布局](rfork-layout.md) | 量化和昇腾 NZ 排布为何必须在读前跑后处理，为何要排除运行期临时缓冲 |
| 5. [传输](rfork-transfer.md) | 清单与 NPU 格式五门怎么验、批次怎么切；显存底层对象由谁保活、主草稿怎么避免重复登记 |
| 6. [租约与生命周期](rfork-lifecycle.md) | 为什么权重传完了还不能立刻当源，续租与慢速归还怎样跑，何时允许回退或销毁 |
| 7. [配置与部署](rfork-config.md) | 13 项配置放哪、默认值、四类端口与双槽分配、以及怎样公平测出启动收益 |
| 8. [报错排查](rfork-troubleshooting.md) | 按原始日志反推阶段，分清确凿证据、候选根因与下一步动作 |
| 9. [版本维护](rfork-maintenance.md) | 历史补丁怎样演进并合入社区上游，升级时怎样隔离旧源实例 |

另可对照文末[对照源码](#对照源码)锚定的社区上游 RFork 官方指南（`docs/source/user_guide/feature_guide/rfork.md`），核对官方架构图、控制面协议与已测模型边界。

## 上线与排错边界核对

上线 RFork 或排查配对失败、假成功与回退中止前，先逐条核对以下生产红线与常见误区：

| 常见现象或误解 | 底层真实机制与风险 | 推荐处理策略 |
| --- | --- | --- |
| 以为「RFork 就是复制进程或共用显存」 | 复用的只是权重字节，接收方照样建独立模型与独立显存，推理期 KV Cache 与源实例完全隔离 | 仍须按完整模型权重加 KV Cache 给新实例留足单卡显存，别指望共享权重省显存 |
| 以为「模型路径相同就能直接互借」 | 先验配置指纹、结构摘要与分片身份，再过五门清单（含逐张量 NPU 格式）才读第 1 字节；但**不逐字节读盘校验内容** | 切分、精度、量化、布局必须完全同构；同路径下若替换等形状权重文件，须改版本或部署策略名隔离 |
| 只跑单实例、首次冷启动或开了 EPLB / 休眠模式却硬开 RFork | 首次无同身份源实例时先搭空模型并转布局、扑空后再回退重做一遍；命中 `enable_sleep_mode`、`weight_transfer_config` 或 `enable_eplb` 直接绕过 | 仅在有多副本弹性扩容且已有热源时开启；确认上述三项可变权重特性未启用 |
| 把 `RFork` 告警当成启动失败，或忽视配置缺失报错 | 缺三项必填或严格项非法会直接抛 `RForkConfigurationError` 中止；可恢复异常在满足 `service_stopped && memory_reset` 双门后会安全回退读盘，仅清理失败才拒绝回退 | 先看最终 `source=transfer|local|fallback|shared_target` 汇总与是否有 `fallback aborted`，别凭单行警告误判 |
| 归还租约收到 `400` 就断定「租约超时过期了」 | 示例协调器里 `400` 是请求头缺失或格式非法；过期租约早被清理，归还时回的是 `404`（而客户端把 `404` 也记作确认收回并附注不证明按时还上） | 收到 `400` 查请求头与接口兼容性；收到 `404` 查传输耗时是否超过租约有效期及是否启用续租 |
| 把「每卡读取字节」等同于「常驻权重大小」 | 加载期尚未重绑的草稿自建词表、量化缩放与后处理派生张量都会进读取清单，且作为源实例期间底层存储会被 `storage_holders` 持续保活 | 以 `RFork weight transfer completed` 日志核实真实传输量，并对比实机加载后的剩余 KV 块数 |
| 看到 `seed service started` 就以为已进候选池 | 首次 `/add_seed` 遇暂态网络错时同样会先打本地启动日志，再打 `advertisement is pending` 等心跳补报；租约未确认前发布还会记为 `DEFERRED` | 逐项核对四种「成功」日志并查协调器侧候选池状态，别把本地监听等同于对外可借 |

## 对照源码

### 怎么开

启动参数传入 `--load-format rfork`，配置写入 `--model-loader-extra-config` 的 JSON（环境变量兜底）。三项必填项为模型地址 `model_url`（`MODEL_URL`）、部署策略名 `model_deploy_strategy_name`（`MODEL_DEPLOY_STRATEGY_NAME`）与协调器地址 `rfork_scheduler_url`（`RFORK_SCHEDULER_URL`），缺任一项或严格类型项非法均在建会话时抛 `RForkConfigurationError` 直接中止启动，不再静默回退；未知配置键会打印告警。默认源实例每 `30` 秒心跳一次；租约归还先做 `3` 次快速尝试（第 1 次立即发出，后 2 次各隔 `30` 秒），暂态失败超限后转入至少 `60` 秒间隔的慢速重试。源端口按 `base + 2 × global_rank + model_slot`（主模型 `0`、草稿 `1`）分配，基数为 `0`、越界或遇 `EADDRINUSE` 占用时自动回退系统动态端口。

外部依赖有两项：第一，每台机器须安装元戎数据系统（`yr.datasystem`）且提供 `get_rpc_port` 与 `batch_register_memory_ex`；第二，须部署协调器实现 `/get_seed`、`/put_seed`、`/add_seed`，以及可选 `/renew_seed_lease` 与 `/remove_seed`（受 `rfork_seed_removal_supported` 控制，默认关闭；示例实现 `examples/rfork/rfork_planner.py` 默认租约 `60` 秒过期，`/remove_seed` 遇活跃租约时转入 `draining` 并返回 `409`，源实例 `60` 秒无心跳由后台 GC 触发排空，`/get_seed` 无可用源时返回 `404`）。命中 `safety.py:mutable_weights_bypass_reason`（`enable_sleep_mode`、`weight_transfer_config` 或 `parallel_config.enable_eplb`）时直接绕过 RFork；全部 `13` 项参数详见[配置与部署](rfork-config.md)。

### 会报什么错

| 日志或报错原文 | 什么时候出现 | 说明什么 |
| --- | --- | --- |
| `RFork weight transfer completed: weights=…, chunks=…, bytes=… GiB, …` | 一次列出的分批读取全部返回成功（TP0 打 `INFO`，其余 `DEBUG`） | 第一种成功；可用 `bytes` 与 `chunks` 核对每卡真实传输量与批数 |
| 加载器返回模型并切换 `eval()` | 加载路径走完 | 第二种成功；不代表 API 已就绪或已当上源实例 |
| `RFork lease release acknowledged: lease=… status=…` | 协调器对归还回 `200`（`DEBUG`）或 `404`（`INFO`） | 第三种成功；`404` 时日志明确注明「不存在，不代表按时归还」 |
| `RFork seed service started for global_rank=…, port=…` | 本地源 HTTP 服务已监听并起心跳线程（`DEBUG`） | 本地服务就绪；若紧接 `planner advertisement is pending`（`WARNING`），说明首次上报待心跳补办 |
| `RFork planner lease release rejected: … status=…` | 归还收到 `200`/`404` 以外的状态码 | `408`/`429`/`5xx` 记可重试（`DEBUG`）；其余（含 `400`）打 `WARNING` 并永久拒绝 |
| `RFork lease release stopped: … worker will not advertise a seed …` | 归还被永久拒绝（`REJECTED`）停止重试 | B 照常对外推理，只是不当源实例 |
| `RFork planner seed acquisition failed: …` / `seed acquisition was unsuccessful; loading locally.` | 借源失败或集群暂无匹配源 | 转入清理与回退；须查前方警告区分「正常首次冷启动」与「协调器异常」 |
| `RFork transfer failed: …, clean up and fall back to default loader` | 建会话、搭模型、直读或后处理遇可恢复异常 | 先做清理，双门均通过才允许回退默认加载 |
| `RFork fallback aborted because seed service or registered memory cleanup failed; …` | 回退前清理失败 | 拒绝再分配第二份模型，直接中止启动 |
| `ImportError: RFork requires the YuanRong TransferEngine, MemoryRegistration, and ErrorCode APIs.` | 初始化无法导入 `yr.datasystem` 三个核心 API | 核对元戎安装包与实际导出接口，不能只看包名是否存在 |

### 开销和什么时候别开

- **接收方照付的开销**：搭空模型、转布局时对空参数跑后处理与流同步、本地显存预登记、向协调器和源实例的 HTTP 往返、分批同步直读；省下的只有找文件、读磁盘、按名切片与主机拷显存。
- **首次冷启动反增工作量**：无同身份热源时，先做的搭模型与布局后处理在回退后会重做一遍，端到端收益必须在同配置下实测对比。打开 `DEBUG` 日志后，`RFork transfer stages: … registration=… metadata=… read=…` 给出预登记、拉清单与直读耗时，`RFork … model layout processing took … seconds` 给出后处理耗时。
- **源实例长期开销**：持续保活已登记权重的底层显存、维持本地源 HTTP 服务与周期心跳；若草稿加载期存在未重绑自建张量，当源期间可能持续占用额外显存。
- **不要开的情形**：单实例不扩容、缺少协调器或元戎传输库、两端切分/精度/量化/布局不同构、启用休眠/在线换权重/`enable_eplb`，或停留在 `v0.30.0` 之前的早期旧版。

### 源码位置

下表逐行锚点归档核验于社区上游 `vllm-ascend@9228f19e`（当前 `main` 基线为 `d9945916`，差异仅在 `rfork_loader.py#L604-L619` 增补 MLA `W_UV`/`W_UK_T` 稠密化处理），路径相对 `vllm_ascend/model_loader/`：

| 入口 | 对应职责 | 关键含义 |
| --- | --- | --- |
| `rfork/rfork_loader.py#L747-L957` | 绕过检查、搭模型、MTP/DSpark 状态恢复、Engram 加载、后处理同步、先登记后借、传输、发布与双门回退 | 显存预登记移出租约有效期；配置错直接中止，清理失败拒绝分配第二份模型 |
| `rfork/safety.py#L9-L21` | `mutable_weights_bypass_reason` | 统一拦截休眠模式、在线权重传输与 `enable_eplb` |
| `rfork/identity.py#L229-L349` | 兼容性指纹、`_resolve_sharded_dp_rank` 与 `build_seed_key` | 配置指纹 + 结构摘要 + 分片角色共同配对，不含 `global_rank` |
| `rfork/session.py#L115-L559` | `register_destination`、`acquire_seed`、`transfer_from_seed`、快慢归还重试与 `DEFERRED` 延期发布 | 登记早于借租约；模型交回与后台还租约、发布新源彻底解耦 |
| `rfork/planner_client.py#L137-L287` | `/get_seed`、`/put_seed`、`/renew_seed_lease` 状态码分支与日志脱敏 | `404` 不证明按时归还；`LEASE_TTL_SEC` 存在时自动续租 |
| `rfork/manifest.py#L87-L214` | `rfork_protocol_version`、严格五元组、逐张量 NPU 格式与总条数/总字节校验 | 五门全过才读第 1 字节；仍非逐字节磁盘内容校验 |
| `rfork/transfer_backend.py#L38-L165`、`#L783-L876` | `1 GiB` / `512` 段上限常量、切段装批、逐批同步直读与完成日志 | 批数下限不能只按总字节除以 `1 GiB` 估算；TP0 打 `INFO`，其余 `DEBUG` |
| `rfork/types.py#L14-L81` | 八状态 `RForkLifecycleState`（含 `REGISTERED`）与 `RForkFallbackCleanupResult` | `can_schedule_seed` 严格要求 `service_stopped and memory_reset` |
| `weight_state.py#L488-L502` | `collect_transferable_tensors`（由 `rfork/tensor_layout.py` 重导出） | `v0.34.0`/`main` 与 NetLoader、BigTensorLoader 共用的规范最短路径 BFS 枚举内核 |
| `examples/rfork/rfork_planner.py#L207-L288` | 示例协调器借/续/还/draining（`409`）与 `400`/`404` 响应 | 示例里过期对应 `404`，`400` 来自请求头缺失或非法 |

**来源与结论对应：**

- 社区上游 RFork 官方指南（总体架构、术语表、工作流、共享草稿 `shared_target` 与 Engram/配置说明）及合入演进 PR `#12995`、`#15439`、`#16734` [S1][S2][S3][S4]。
- 启动主流程、可变权重绕过守卫、配置错误中止与双门清理回退 [C5][C6]。
- 兼容性指纹、`sharded_dp_rank` 与 `seed_key` 组装规则 [C7]。
- 先登记再借租约、传输三段、可选续租、快慢归还重试、`DEFERRED` 延期发布、八状态机与 `can_schedule_seed` 双门定义 [C8][C9][C14]。
- 元数据协议与五门清单/NPU 格式校验 [C10]；`1 GiB` / `512` 段切段装批与逐批同步直读 [C11][C12]；四张量装批例为教学示意设定 [A]。
- 示例协调器借还与 `400`/`404` 分流行为 [C13]；「`400` 本身不能证明租约过期」由示例协调器行为推得，生产环境协调器实现未核 [I]。

**待核：**

- 生产环境协调器的状态码约定、是否返回 `LEASE_TTL_SEC` 与是否支持 `/remove_seed` 撤销：仓库仅含示例协调器，缺生产侧接口实现说明。
- 实际集群中满足 `get_rpc_port` 与 `batch_register_memory_ex` 契约的元戎传输库版本，以及同配置下 RFork 对比默认加载的实机端到端耗时曲线：缺现场部署与实测日志。
