---
id: cpu-binding
title: CPU 绑核：线程亲和性与 NUMA 局部性
type: feature
legacyAnchors:
  放到-glm-双机8-个-worker-各绑在哪里: 多机部署时怎样按本机设备号分核
  复杂异构实战对照glm-双机-8-卡-worker-的绑核映射与边界: 多机部署时怎样按本机设备号分核
  跨两台机器时怎样用本机设备编号分配-cpu-亲和性: 多机部署时怎样按本机设备号分核
  绑核把-worker-钉在哪些核上: 为什么芯片算得飞快却还在等-cpu-喂活
  为什么要限制运行范围代价是什么: 不绑核时会发生什么绑核又要付出什么代价
  七步挑核与角色拆分如何从-cpuset-分到每个线程: 七步挑核与角色拆分从-cpuset-分到每条线程
  拿不到拓扑核太少换了产品会怎样: 换了机型拓扑缺失或核不够分时会怎样
  怎么开: 启动开关与日志排障核对
  会报什么错: 启动开关与日志排障核对
  开销和什么时候别开: 启动开关与日志排障核对
  开箱启动配方与日志排障速查: 启动开关与日志排障核对
  生产边界与防坑速查表: 容器与跨机型配置边界核对
  常见误解: 启动开关与日志排障核对
summary: >-
  从物理拓扑与主机喂活瓶颈讲起，拆解 Worker 启动收尾阶段的 CPU 绑核、硬件中断分核与 NUMA 内存页迁移机制：从就近亲和交集建池、单节点跨界补池与同池平分，到 Atlas A2/310P、A3 与 Ascend 950 差异化路径、910B3 回退标本及 migrate_memory 边界。
aliases:
  - NUMA
  - CPU 绑核
  - CPU Binding
  - cpu_binding
  - enable_cpu_binding
  - bind_cpus
  - CpuAlloc
  - global_slice
  - global-slice
  - topo_affinity
  - 核绑定
  - NPU 亲和性绑核
  - taskset
  - numactl
  - migratepages
  - irqbalance
  - migrate_memory
chapters:
  - '08'
order: 120
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1154-L1168'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L563-L568'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1203-L1237'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L250-L356'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/cpu_binding.py#L14-L52'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/cpu_binding.py#L255-L625'
  - 'vllm-ascend@c09d3e20:vllm_ascend/cpu_binding.py#L639-L802'
  - 'vllm@ced6857a:vllm/config/parallel.py#L292-L315'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/cpu_binding.md#L1-L149'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/cpu_binding.md#L168-L260'
  - 'https://github.com/vllm-project/vllm-ascend/blob/921ccc52c6d8c9864190b981792318a489aeadf4/docs/source/user_guide/feature_guide/cpu_binding.md'
  - 'raw:sha256-50b8c0905108e9ea033cbf7d6b2f1f82849f87c45f2fc7fc4bdc10599bd3a63e.md#L1-L645'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L966-L1042'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1712-L1719'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: engine-processes
    kind: builds-on
    note: 先知道 Worker 是哪个进程、主机侧负责什么，再看它被钉在哪
  - to: hardware-devices
    kind: builds-on
    note: 分清 CPU、NPU、主机内存与服务器，硬件规格归那一页
  - to: device-memory
    kind: builds-on
    note: 绑核管的是主机内存的位置，与设备显存物理隔离
  - to: npu-worker-lifecycle
    kind: builds-on
    note: 绑核发生在权重加载、显存探测与图捕获之后的启动收尾阶段，完整顺序见该页
  - to: inference-performance-analysis
    kind: builds-on
    note: 先在性能剖析时间线里确认存在主机侧算子下发空泡，再决定是否调优 CPU 绑核与 NUMA 亲和
  - to: acl-graph
    kind: alternative-to
    note: 另一条减少主机侧下发开销的路；两者管同一段主机时间，可以同时开
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-50b8c0905108e9ea033cbf7d6b2f1f82849f87c45f2fc7fc4bdc10599bd3a63e.md
  - >-
    raw/sha256-c0fbe217bc1aaa80b021fd6619fcd2b5257c3d572b2f36f0421b84c75a487919.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

## 为什么芯片算得飞快，却还在等 CPU 喂活？

把一台 8 卡昇腾推理服务器想象成一间高周转的厨房：每张 NPU 就像火力全开的主厨，逐词生成（decode）阶段算完一步常常不到一毫秒；而跑在主机 CPU 上的 Worker 进程，则是守在出菜口边的备菜员——每一步都要先把这一轮的输入形状、块表索引和算子指令打包好，再塞进 NPU 的任务队列。只要备菜员手脚慢了几十微秒，火力再猛的主厨也只能干站着等菜，这就是推理调优里常说的 **Host-bound（CPU 喂活跟不上导致 NPU 空转）**。这段等待不是开机付一次，而是**每生成一个新 token 都要重来一遍**。

多路 ARM 服务器上的 CPU 备菜员会突然变慢、变抖，根源藏在主板物理布线里。可以先打开 [Atlas 800T A2 的 3D 拆解图](#/hardware?level=2)，找出上层主板的 4 颗 CPU、内存条和下层载板上的 8 个 NPU 模组。实际 NUMA 归属还要查看本机拓扑。

- **NUMA（Non-Uniform Memory Access，非一致性内存访问）**：多路或多裸片（Die）ARM 服务器把 CPU 核心分成几个“社区”，每个社区紧挨着直连自己的一组本地内存条和本地 PCIe 通道，合称一个 **NUMA 节点**。线程读写本节点内存，就像伸手拿自己桌上的单据；一旦线程被操作系统挪去另一个节点，或内存页留在对面节点，每次读写都要绕行跨片互联总线，时延明显拉长、有效带宽同步下滑（主机内存页表与锁页机制见 [主机内存与大页](host-memory-and-hugepages.md)）。
- **IRQ（硬件中断请求）**：主机向 NPU 提交队列发触发信号，或 NPU 算完任务更新完成队列、通知 CPU“活干完了”，都会触发硬件中断。如果不把这两路 NPU 中断单独钉在固定核心上，Linux 的 `irqbalance` 服务会把中断随机撒到各个核心，随时打断正在喂活的主线程并冲掉它的高速缓存。

CPU 绑核的目标很直接：在 Worker 启动收尾阶段，把负责喂活的主线程、后台接口线程和本卡硬件中断，统统钉在这张 NPU 就近直连的少数逻辑 CPU 核上，并在条件允许时把进程已分配的主机内存页一起搬到就近节点（注意绑的是主机侧 CPU 线程、主机内存页和 NPU 硬件中断，并非给 NPU 内部计算核绑定）：

```wiki-diagram
file: cpu-binding-plate-numa-cutaway
```

顺着算法往下走前，先认清五个基础角色：

- **逻辑 CPU**：操作系统能单独派活的执行单元，从 0 开始编号；一台多路 ARM 推理服务器通常有上百个逻辑 CPU。
- **CPU 亲和性（CPU affinity）**：允许某条线程落在哪些逻辑 CPU 上运行的集合。绑核只是限制“自己能去哪”，**不会**把这些核变成本进程独占（真正隔离同机其他进程需靠容器 `cpuset` 或整机编排）。
- **cpuset**：容器（如 Docker / Kubernetes）或作业调度器划给本进程的允许 CPU 范围。绑核永远只能在 `cpuset` 圈定的笼子里挑核，越不出边界。
- **ACL 线程与 release 线程**：ACL（Ascend Computing Language）是昇腾底层设备接口层。运行时会自动拉起两条后台线程——`acl_thread` 专管向设备提交接口调用，`release_thread` 专管异步回收资源。在 Atlas A2/A3/310P 上，绑核会把它们各单独钉在一个核上。
- **页迁移开关（`migrate_memory`）**：绑核默认会尝试调用 `migratepages` 把进程已经分配出来的主机内存页搬到就近 NUMA 节点；在 `v0.30.0` 起，如果开启了 [Engram 条件记忆](engram-conditional-memory.md) 的主机内存卸载，Worker 会主动传 `migrate_memory=False`，跳过全进程迁页，以免破坏已经钉死的统一虚拟寻址锁页共享区（`HOST_UVA`）。

这件事刻意安排在 **Worker 启动的最后一步**——等权重加载完、显存摸底测完、decode 图捕获完、ATB（昇腾加速库）算子预热结束后、正式对外接请求之前执行（完整冷启动顺序见 [NPU Worker 生命周期](npu-worker-lifecycle.md)）。这样可以让热路径上的主机内存先全部分配定型，再一次性完成页迁移与线程钉核。绑核只管主机侧节奏，不改变设备侧算子实现与模型权重数值（未开启 [批不变性](batch-invariance.md) 的在线服务中，只有当主机喂活节奏间接改变动态合批形状时，才可能连带出现批次相关的浮点末位差异）。

## 不绑核时会发生什么，绑核又要付出什么代价？

不做绑核时，Linux 调度器会为了全局负载均衡，随时把 Worker 线程在整机上百个核之间挪来挪去。在高并发推理里，这会引发三种叠加损耗：

1. **跨 NUMA 绕路访存**：线程和它读写的主机元数据不在同一节点，甚至远离直连本卡的 PCIe 根桥，每一步备料与提交都要多跨一次片间总线。
2. **被抢占后搬家、缓存变冷**：线程刚把热点数据结构预热进当前核的 L1/L2 缓存，就被调度器挪去了另一个核，回来后缓存全部重热，主机忙碌时抖动格外明显。
3. **单机多卡互相踩核**：一台 8 卡机器同时跑 8 个 Worker，如果不划分清楚各自的核段，几个 Worker 在解码高峰期扎堆抢同一批核心，就会把尾延迟（P99）拉出尖刺。

因为 decode 阶段每一步设备计算极短，主机侧只要抖动几十微秒，气泡就会直接叠进每个 token 的生成耗时里。同一战线上还有 [图回放](acl-graph.md)（把一整串小算子录成一次重放以砍掉逐算子下发次数）与底层运行时的异步下发队列（见 [昇腾运行时与调优](ascend-runtime-and-tuning.md)），它们削的是同一段主机时间，可以叠加开启。

但绑核不是免费的午餐，上线前必须看清四项真实代价与边界：

- **核池过窄反而自找拥堵**：一个 Worker 进程里跑着 Python 主线程、算子下发、日志、通信等不止几条线程；一旦把亲和集合压得太小，线程反而挤在少数核上排队，喂活更慢。
- **迁页是一次性搬家，不是永久分配策略**：`migratepages` 只搬运当时已经分配出的内存页，不保证之后运行期新申请的页全部落回本节点；如果镜像里缺 `numactl` 工具，这一步会直接跳过，而且代码未强校验子进程返回码，现场需用页分布工具核实。
- **绑中断需要宿主机权限，且会波及整机**：要把 NPU 的提交队列与完成队列中断写入 `/proc/irq/*/smp_affinity`，容器必须具备写权限；若宿主机正在跑 `irqbalance` 且进程能调用 `systemctl`，绑核逻辑会打印警告并直接停掉整机的 `irqbalance` 服务，影响同机其他业务。
- **失败只告警、不拦启动、不回滚**：Worker 捕获绑核过程抛出的异常后只打一条警告就放行启动。因此“服务正常监听端口”绝不等于“核、页、中断全绑好了”，失败前已经改完的线程亲和性也不会自动回滚。

## 七步挑核与角色拆分：从 `cpuset` 分到每条线程

先看下面这张完整架构蓝图，把「入口与架构守卫 → `DeviceInfo` 采集 `cpuset`/拓扑 → 三路机型建池与无拓扑回退 → 按位置切四类角色 → 线程/迁页/中断落地」的整条执行链一次看清：

```wiki-diagram
file: cpu-binding
```

每台 ARM 服务器上的 Worker 启动收尾时，会按固定七步把核分给每条线程：

1. **先看总开关**：配置项 `enable_cpu_binding` 默认开启（参数细节见 [enable_cpu_binding 参数页](../params/enable-cpu-binding-f0fbd89fe35b.md)）；显式设为关闭时后面全部跳过。
2. **再看 CPU 架构**：只有 ARM 服务器才继续；在 x86 主机上会打一条跳过日志直接返回，识别不出架构名同样按跳过处理。
3. **读自己的 `cpuset`**：从 `/proc/self/status` 读出容器或宿主机真正允许本进程使用的逻辑 CPU 列表（`Cpus_allowed_list`）。这是硬天花板——绝不能拿“整机总核数 ÷ 卡数”去猜每个 Worker 分到几核。
4. **建“逻辑核 → NUMA 节点”对照表**：调用 `lscpu -e=CPU,NODE` 查清每个逻辑 CPU 属于哪一个 NUMA 节点，后面判断是否单节点、往哪里迁页全靠这张表。
5. **拼出本卡的 CPU 池**：把硬件拓扑（`npu-smi info -t topo`）给出的本卡亲和核，与本进程 `cpuset` 求交集。这里藏着一个极容易忽略的关键动作——**只要交集里的核全部落在同一个 NUMA 节点内，代码就会自动把编号下一个 NUMA 节点里允许的核也补进池子**（到最后一个节点就绕回节点 0；如果下一节点在 `cpuset` 里没核，池子保持不变）。只有当交集本来就横跨两个及以上节点时，才不扩池。如果多张卡算出了完全相同的扩展池，最后按卡号顺序把池子平分（并把本进程不可见、但亲和核与 `cpuset` 有重叠的同机卡一并算进分组，避免多进程撞核）。
6. **按池内顺序切角色**：角色分配**只认在池子里的排列位置，不认核属于哪个 NUMA 节点**——最前面 2 个核留给本卡硬件中断（第 1 核给提交队列触发中断 `sq_send_trigger_irq`，第 2 核给完成队列更新中断 `cq_update_irq`），最后面 2 个核分别分给 `acl_thread` 和 `release_thread`，中间剩下的核全部交给主线程及子线程。
7. **落地执行三板斧**：先用 `taskset -acp` 把主进程及全部子线程绑到主线程池，再把 `ps -Te` 查出来的 `acl_thread`、`release_thread` 用 `taskset -cp` 各自挪到末尾 2 核；接着当 `migrate_memory=True` 且存在 `migratepages` 时，按池里**编号最小的核（`cpu_pool[0]`）**所在节点尝试迁移已有内存页；最后写入两路硬件中断的核掩码。

用上游设计文档里的标准 A2 算例把第 5、6 步算透（算法教学示意，非具体机房实测核号）：假设 NPU0 与 NPU2 物理上挂在同一个 PCIe 根桥下，亲和核都是 `144-167`（共 24 核，全在节点 $k$），两个独立进程各自只看到其中一张卡，且两者的 `cpuset` 都是 `144-191`。因为交集 24 核全落在一个节点里，代码先拉来下一节点（节点 $k+1$）允许的 `168-191` 凑成 48 核共享池，再把本进程看不见但亲和有重叠的卡也拉进分组按序平分——NPU0 拿前段 `144-167`，NPU2 拿后段 `168-191`：

$$N_{\text{per-NPU}} = \frac{24 + 24}{2} = 24\text{ 核}, \qquad N_{\text{main}} = 24 - 2_{\text{IRQ}} - 1_{\text{ACL}} - 1_{\text{release}} = 20\text{ 核}$$

| 分配阶段 / 角色（上游 A2 算法示意） | 计算口径 | 核数 | 核号区间 |
| --- | --- | --- | --- |
| 硬件亲和核 `144-167` $\cap$ `cpuset` | 全落同一节点，触发跨节点补池 | **24 核** | `144-167` |
| 扩展后的共享池 | $24 + 24$（补下一节点 `168-191`） | **48 核** | `144-191` |
| 两卡按序平分（NPU0、NPU2 共用） | $48 \div 2$ | 每卡 **24 核** | NPU0 `144-167`；NPU2 `168-191` |
| 硬件中断预留（SQ + CQ IRQ） | 池最前 2 核 | **2 核** | 各卡分段前 2 核 |
| 设备接口 / 资源释放后台线程 | 池倒数第 2 核 / 最后 1 核 | 各 **1 核** | 各卡分段末 2 核 |
| Worker 主线程池 | $24 - 2 - 1 - 1$ | **20 核** | 各卡分段中间 20 核 |

请留意迁页锚点的微妙后果：代码并不是机械地把页迁回“硬件拓扑标明的那个亲和节点”，而是迁到**本卡最终分到的核池里编号最小的那个核（`cpu_pool[0]`）所在的节点**（若单卡独占触发补池，其末尾 ACL/release 线程也会落在下一节点）。在上面的例子里，NPU0 的最小核是 `144`（留在原节点 $k$），而 NPU2 的最小核是 `168`（落到了下一节点 $k+1$）——这意味着 NPU2 的整段线程与迁页都落在了隔壁节点。因此，**“多卡之间互不踩核”和“所有访存都在本地零跨片”是两件事**，绑核压低的是无序争抢与随机跨片，并不是物理消除了跨节点访存。

## 换了机型、拓扑缺失或核不够分时会怎样？

机房现场的硬件拓扑、容器 `cpuset` 和昇腾产品线并不总像标准 A2 那样规整。下面这张拓扑与分核对照图把 A2/310P、A3 与 Ascend 950（A5）三条路径，以及单节点补池引发跨片绕路的物理根因同屏摊开：

```wiki-diagram
file: cpu-binding-fig-numa-topology
```

遇到不同机型或异常现场时，绑核逻辑会按四条规则分流：

- **A2/310P 读不到硬件拓扑亲和时**：自动退回按**全局逻辑设备编号**把允许的核平均切开（`global_slice`）。之所以按全局编号切，而不是按“本进程看到的那几张卡从 0 起算”，是因为多个独立 Worker 进程各只看见一部分卡，如果各自从 0 切分就会把核切重叠；只有各进程共享同一份 `cpuset`、同一套全局设备总数且各自持有不同全局卡号时，切出来的分段才互不重叠。代价是放弃了硬件就近亲和，局部性好坏完全取决于核号排布与 NUMA 划分。Atlas A3 默认直接走这条路。
- **每卡分不到 5 个核时**：在需要预留中断核的机型上，2 个中断核 + 至少 1 个主线程核 + 1 个 ACL 核 + 1 个 release 核，每卡硬底线是 **5 核**（不含中断预留的分支底线为 3 核）。容器 `cpuset` 划得太窄凑不齐 5 核时，分配阶段会抛出核数不足异常，但 Worker 会接住异常转为一条警告并继续启动服务——服务看似正常跑起来，实际上没有绑上核。
- **`cpuset` 跨 NUMA 不均衡时**：绑核收益会明显打折。官方建议把容器允许核尽量均匀地分布在各个 NUMA 节点上；如果 `cpuset` 偏在一侧，另一侧的卡就挑不到本地核，甚至直接与硬件亲和列表无交集而报错跳过。
- **换了昇腾产品线，分核逻辑随之切换**：Atlas A2 与 310P 默认走硬件拓扑亲和，Atlas A3 默认走全局设备号均分，Ascend 950（A5）直接进入独立的完整核簇路径，不能把“每卡 5 核”的经验硬套到所有机型上。

| 昇腾机型 | 默认挑核模式 | 每卡核数门槛与角色切分 | 查不到硬件拓扑时的行为 |
| --- | --- | --- | --- |
| Atlas A2 / 310P | 按拓扑就近亲和（`TOPO_AFFINITY`，单节点触发补池） | 至少 5 核：前 2 核中断 + 中间主线程 + 末 2 核 ACL/release | 自动退回 `global_slice` 全局均分 |
| Atlas A3 | 按全局逻辑设备编号均分（`GLOBAL_SLICE`） | 同上（至少 5 核），须同 `cpuset` 与同设备总数防重叠 | 默认即不依赖拓扑 |
| Ascend 950（A5） | 完整 CPU 核簇（8 核或 16 核） | 整组核簇全归主线程，不单切 ACL/release、不绑 IRQ；另将主机 UVB 轮询线程绑至 NUMA0（除 CPU0） | 直接跳过 Worker 绑核，不退回 `global_slice` |

## 换到 Ascend 950，为什么不能沿用每卡五个核？

前面的五核角色拆分只适用于 A2、A3 和 310P。到了 Ascend 950（950PR / 950DT，代号 A5），绑核逻辑改走一条独立路径：从本卡的亲和 NUMA 节点里，直接为每个 Worker 挑选**一个完整的物理 CPU 核簇（cluster）**。

核簇是一组物理上紧邻、共享末级缓存的逻辑处理器：当 `lscpu` 显示每物理核单线程（`Thread(s) per core = 1`）时，一组核簇包含 **8 个逻辑 CPU**；开启双线程超线程（`Thread(s) per core = 2`）时，一组核簇包含 **16 个逻辑 CPU**。两张 950 卡跑两个 Worker，在单线程下至少需要 $2 \times 8 = 16$ 个完整且位于亲和节点内的可用逻辑 CPU，既不能按旧经验用 $2 \times 5 = 10$ 去估，也不能只看 `cpuset` 总核数凑够 16 却把核簇切得支离破碎。

950 路径在线程与中断上还有三处不同：

1. **绑定主机 UVB 轮询线程**：除了给 Worker 分核簇，代码还会通过 `ps -Te` 扫描宿主机上负责昇腾 950 硬件互联窗口轮询的后台线程（UVB，`uvb_poll_window_thread`），把它们统一钉在 `cpuset` 允许的 NUMA0 核上（刻意避开 CPU0）。
2. **不单切 ACL/release、也不写中断亲和**：整组核簇全部交给主角色，因此启动日志里只会打印 `Ascend 950 NPU0: worker=[...]`，看不到 `acl=[...]` 和 `release=[...]`——这只说明未单独为它们切片，不代表这两条后台线程不存在；同时日志会明确记录跳过 IRQ 绑定，不会改动 `/proc/irq/*/smp_affinity`，而已有内存页在具备 `migratepages` 时仍照常迁移。
3. **容器必须共享主机 PID 命名空间**：容器能看见 `/dev/davinci*` 设备，不代表它能看见宿主机进程表。创建 Docker 容器时必须传入 `--pid=host` 才能发现并绑定 `uvb_poll_window_thread`（注意区分：`--pid=host` 用于跨容器看见宿主机进程与线程，`--ipc=host` 用于进程间共享内存，例如 [Engram 本地共享](deepseek-v4-1-flash.md#engram-为什么把另一笔内存账放到主机上)，两者各管一摊，不能互相替代）。

## 多机部署时怎样按本机设备号分核

把服务扩到双机 16 卡（例如两台 8 卡 Atlas A2，跨机组成 `TP8 / DP2` 或 `EP16`）时，常有人把“全局通信编号”和“本机绑核编号”搞混。规则其实非常干净：**跨机集合通信用的全局 `rank` 是 `0–15`，但每台机器的 CPU 绑核一律只认本机可见设备号 `0–7`**——第二台机器（`node1`）的 8 个 Worker 同样从本机 NPU0 开始数起，各自对照自己主板上的 PCIe 与 NUMA 物理拓扑去挑核。[八卡服务器 3D 图](#/hardware?level=2)示意主板和加速模组的位置，图中的左右关系不能用来判断 NUMA 归属。

| 决定本机 Worker 绑在哪的五个输入（以 Atlas A2/310P 默认拓扑亲和为例） | 多机每台 8 卡场景下的对应关系 |
| --- | --- |
| 本机 Worker 序号 | 每台机器独立从 `0–7` 起算（与跨机全局通信 `rank 0–15` 解耦） |
| 对应的物理 NPU | 按本机可见卡号 `0–7` 映射到本机物理设备号 |
| 亲和的 NUMA 节点 | 由本机 `npu-smi` 硬件拓扑查询该卡直连的就近节点 |
| 初始核池与扩池规则 | 取「本卡亲和核 $\cap$ 进程 `cpuset`」；全落单节点时补入编号下一节点的允许核 |
| 多卡同池防重叠切分 | 同机多张卡命中同一扩展池时按卡序平分（末卡收余数），且会把本进程不可见但亲和核与 `cpuset` 有重叠的同机卡一并纳入分组计数 |

上述按本机设备号独立分核的原则适用于所有多机昇腾部署，具体挑核路径仍按上节机型表区分（Atlas A3 默认走本机 `global_slice` 全局均分，Ascend 950 走亲和节点内 8/16 核整簇且不回退 `global_slice`）；历史双机 16 卡异构旗舰模型 `GLM-5.3-Flash` 的 20 进程排布与专属绑核实录，已独立归档至 [GLM-5.3-Flash 分册六：双机 CPU 绑核实录](glm-5-3-flash-ascend-runtime.md#双机-cpu-绑核性能剖析与-glm5-教程同文件分叉)。各机房服务器的实际 NUMA 节点数、每节点核数与卡到核的实测映射并不相同，硬件规格与设备映射边界统一归 [硬件与设备](hardware-devices.md#主机内存和设备显存分别记什么账)。

## 真机观测：Ascend 910B3 容器回退 `global-slice` 实录与实测边界

在真实 `Ascend 910B3`（A2 代际、`CANN 9.1.0`、`vllm-ascend 0.30.0`）容器环境里，我们实机捕获了两份代表性的 CPU 绑核运行日志标本（完整硬件指纹与实测档案见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）：

| 真机环境标本 | 宿主机 CPU 与 NUMA 指纹 | 实际观测到的绑核行为与日志证据 |
| --- | --- | --- |
| **8 卡 `Qwen3-30B-A3B`**（`TP=4+EP=4` 与 `DP=2+TP=4+EP=8`） | `192 vCPUs` ARM `TaishanV110`（`8 Sockets / 8 NUMA`，每路 `24` 核，禁睿频 `2,400 MHz`，`1.4 TiB` RAM） | 容器内 `npu-smi` 查不到拓扑亲和，全部 4 个 / 8 个 Worker 均打印 `WARNING: NPU topo affinity not found. action: fallback to global-slice CPU binding.` 并退回全局设备号均分 |
| **单卡 `Ascend 910B3` 容器**（`16 vCPUs`） | `16 vCPUs`（`2 Sockets / 2 NUMA`） | 完整捕获 6 步链条：① `mode=topo_affinity rank=0 visible_npus=[0]` → ② 触发 `fallback to global-slice` → ③ 切分 `NPU0: main=[2..13] acl=[14] release=[[15]]`（前 2 核 `0, 1` 预留 IRQ） → ④ 镜像缺 `migratepages` 跳过迁页 → ⑤ `/proc/irq` 无写权限跳过中断绑核 |

**实测边界声明**：上述 `Ascend 910B3` 档案实证了容器环境下 `topo_affinity → global-slice` 回退、`2 + 12 + 1 + 1` 角色切分以及缺 `migratepages` / 无 `/proc/irq` 写权限时的逐级静默降级，但**绑核开/关端到端 A/B 吞吐与时延收益暂无本站 `Ascend 910B3` 真机对照实测**。因此本页不编造任何加速比或毫秒级延迟差值，正文中的 `24 → 48 → 20` 核与 `2 × 8 = 16` 核均为源码算法静态推导与教学示意。

## 启动开关与日志排障核对

### 开关入口与环境变量协同边界

在 ARM 昇腾服务器上，`additional_config.enable_cpu_binding` 自 `v0.18.0rc1` 起默认就是 `True`，常规单机或多机部署无需手动开启（参数定义与默认值谱系见 [enable_cpu_binding 参数页](../params/enable-cpu-binding-f0fbd89fe35b.md)）。部署前先理清四类常见变量与工具的真实分工：

- **唯一原生开关（无同名环境变量）**：`v0.30.0` 到 `main` 均**不存在** `VLLM_ASCEND_ENABLE_CPU_BINDING` 环境变量，开关统一由 `--additional-config '{"enable_cpu_binding": true/false}'` 控制；若误传上游 GPU 参数 `--numa-bind`，昇腾平台层会自动将其置 `False` 并用 `setdefault("enable_cpu_binding", True)` 兜底（保留用户显式传入的 `false`），同时清空忽略 `--numa-bind-nodes` 与 `--numa-bind-cpus`。
- **与 `OMP_NUM_THREADS` / `CPU_AFFINITY_CONF` 的叠加**：`OMP_NUM_THREADS` 决定 PyTorch/OpenMP CPU 线程池并发度，若在容器窄核池里未加限制、让 OpenMP 按整机核数拉满线程，反而会在被钉死的少数核上互相抢占；`CPU_AFFINITY_CONF=1` 是 `torch_npu` 底层粗粒度亲和变量，可与 `vllm-ascend` 的分角色细粒度绑核叠加使用（详参 [昇腾运行时与调优](ascend-runtime-and-tuning.md)）。
- **与 `ASCEND_RT_VISIBLE_DEVICES`、`taskset` 及容器 `cpuset` 的交互**：容器 `cpuset` 与外层预包 `taskset` 共同构成 `/proc/self/status` 中的 `Cpus_allowed_list` 硬天花板，`bind_cpus` 只能在交集内再挑核；在 `global-slice` 模式下，多进程隔离高度依赖各实例看到一致的 `cpuset` 与全局卡数视角（由 `ASCEND_RT_VISIBLE_DEVICES` 与 `npu-smi info -m` 映射决定）。
- **主机工具与 950 容器依赖**：完整执行依赖 `taskset`（`util-linux`）、`migratepages`（`numactl`）、`ps`（`procps`）、`lscpu` 与 `npu-smi`（缺 `numactl` 仅跳过迁页）；Ascend 950 容器还需加 `--pid=host` 才能发现并绑定宿主机 `uvb_poll_window_thread`。

当容器 `cpuset` 过窄（每卡不足 5 核）、由 Kubernetes CPU Manager 做外层独占编排，或做绑核开/关性能对照排障时，用下面这条命令显式关闭原生绑核：

```bash
vllm serve Qwen/Qwen3-8B \
  --tensor-parallel-size 2 \
  --additional-config '{"enable_cpu_binding": false}'
```

启动前可在容器内运行下面三条只读巡检命令，核对本机 NUMA 核表、卡到 CPU 亲和拓扑与**容器进程允许核上限**；服务启动完成后，再对目标 Worker 进程逐线程核验实际落地的亲和核（也可配合 [推理工作台](#/tools) 与 [昇腾附加配置体系](ascend-config-system.md) 校验配置组合）：

```bash
# 1. 启动前巡检：本机 NUMA 分布、NPU 亲和拓扑与容器 cpuset 上限
lscpu -e=CPU,NODE
npu-smi info -t topo
grep Cpus_allowed_list /proc/self/status

# 2. 启动后核验：检查目标 Worker 进程内各线程（主线程 / acl_thread / release_thread）实际绑核结果
grep -H Cpus_allowed_list /proc/<worker-pid>/task/*/status
```

### 日志与报错速查

| 现象 | 日志 / 异常文本 | 说明 |
| --- | --- | --- |
| 绑核过程抛出异常 | `Bind cpus failed in rank%s: %s Skip binding cpu.` | Worker 捕获异常记警告并继续启动，已生效的线程亲和不回滚 |
| 读不到允许列表 | `Can not found specific 'Cpus_allowed_list' in the '/proc/self/status' file.` | 进程状态文件缺少允许核列表 |
| 拿不到在跑的卡 | `Can not get running npu info.` | `npu-smi` 未查到可用设备或与可见设备交集为空 |
| 亲和核与 `cpuset` 零交集 | `CPUs available in 'Cpus_allowed_list' conflict with NUMA affinity.` | 容器核集与硬件亲和范围完全错开 |
| 核数不够 | `The number of CPUs is insufficient. Each NPU requires at least 5 CPUs.` | 需预留中断机型至少要 5 核（2 中断 + 1 主 + 1 ACL + 1 release） |
| 读不到 NUMA 布局 | `lscpu command output error, no NUMA node available. Please check!` | `lscpu -e=CPU,NODE` 未解析出节点映射 |
| 拿不到拓扑（非错误） | `NPU topo affinity not found. action: fallback to global-slice CPU binding.` | A2/310P 自动退回全局均分（910B3 容器实测常见） |
| 无迁页工具（非错误） | `The 'migratepages' command is not available, skipping memory binding.` | 仅跳过页迁移，线程绑核照常生效 |
| 停用中断均衡服务 | `The irqbalance service is running and has been stopped.` | 为使中断亲和生效而停止整机服务 |

### 启动开销与关闭时机

绑核开销全部集中在启动收尾：几次轻量系统命令（查设备拓扑、列核与 NUMA、列线程）、一次页迁移和写两路中断亲和掩码，运行期无周期性开销。以下场景建议关闭或无需关注：x86 主机（本就会跳过）、容器 `cpuset` 每卡不足 5 核或与其他服务共享窄核池、纯功能冒烟验证，或由外层 Kubernetes 编排系统统一做整机核心独占隔离时。

## 容器与跨机型配置边界核对

| 现象与触发条件 | 实际生效行为与根因 | 推荐处理策略 |
| --- | --- | --- |
| 误配 `VLLM_ASCEND_ENABLE_CPU_BINDING` 或在窄核池放任 `OMP_NUM_THREADS` 过大 | 该环境变量在源码中不存在不会生效；过多 OpenMP 线程挤在少量绑定核上引发调度争抢 | 改用 `--additional-config '{"enable_cpu_binding": ...}'`，并按每卡主线程池核数收紧 `OMP_NUM_THREADS` |
| 容器 `cpuset` 给得过窄（A2/A3/310P 每卡 `< 5` 核） | 抛核数不足异常后被 Worker 捕获转警告，服务照常启动但未完成绑核 | 扩容容器 `cpuset`（尽量按 NUMA 节点均衡分配），或显式设 `enable_cpu_binding: false` 交由外部编排 |
| 自建镜像漏装 `numactl`（缺少 `migratepages`） | 仅跳过已有内存页迁移，线程仍会钉核，但跨节点冷页留在远端拉低局部性 | 补装 `numactl`（官方镜像自 `v0.18.0rc1` 起已预装），并用页分布工具复核落地结果 |
| 普通容器无 `/proc/irq` 写权限，或宿主机正运行 `irqbalance` | 无写权限时跳过中断绑核（`v0.34.0+` 已移去 `--privileged=true` 宽权提示）；有权限且可用 `systemctl` 时会自动停掉整机 `irqbalance` 服务 | 多业务混部机器谨慎授予中断写权限；容器内无 `systemctl` 且看重中断局部性时由宿主机统一规划 |
| 在 x86 主机上开启 `enable_cpu_binding` | 入口检测到非 ARM 架构后打一条跳过日志直接返回，不做任何绑核 | 无需折腾该参数，x86 侧按宿主机 `numactl` / `taskset` 外部编排 |
| 开启 Engram 主机内存卸载（`cpu_offload=true`） | Worker 自动传 `migrate_memory=False`，保留线程与适用 IRQ 绑核但跳过全进程迁页以保护 `HOST_UVA` 锁页区 | 属于预期保护行为，勿手动强行对 Worker 进程执行全量 `migratepages` |
| Ascend 950 容器未加 `--pid=host` 或核簇不完整 | 找不到宿主机 `uvb_poll_window_thread` 而跳过轮询线程绑核；无拓扑或无完整 8/16 核簇时跳过 Worker 绑核（不退回 `global_slice`） | 重建容器加入 `--pid=host` 并按 8/16 核整簇校验亲和节点内的 `cpuset` |
| 启动命令照搬 GPU 经验传 `--numa-bind` / `--numa-bind-nodes` / `--numa-bind-cpus` | 平台层关闭上游 `--numa-bind` 并在未显式配置时自动补开 `enable_cpu_binding=true`（已显式配 `false` 则保留），同时忽略后两个节点/核列表参数 | 改用 `--additional-config '{"enable_cpu_binding": true/false}'`，并在 [推理工作台](#/tools) 核验最终配置 |

## 对照源码

### 源码位置

按「谁触发 → 谁选模式 → 谁建池切角色 → 谁落线程/迁页/绑中断」对照 `v0.30.0` 主基线源码（`v0.30.0 / v0.32.0rc / v0.34.0 / main` 四版本差异矩阵见上方版本切片）：

| 要核对的内容 | 固定源码与官方文档锚点 |
| --- | --- |
| Worker 启动收尾调用、`migrate_memory` 与异常转告警 | `vllm_ascend/worker/worker.py` `bind_cpus` 调用段 [C1] |
| `enable_cpu_binding` 默认值与上游 `numa_bind` 转换/忽略 | `vllm_ascend/ascend_config.py` [C2]、`vllm_ascend/platform.py` [C3]、上游 `vllm/config/parallel.py` [C8] |
| A2/A3/310P/A5 模式与能力位（`IRQ_CPU_RESERVATION` / `CLUSTER_CPU_TOPOLOGY`） | `vllm_ascend/device/hardware_profile.py` [C4] |
| 最低核数常量（5 / 3 核）、8 核簇与 `is_arm_cpu` 守卫 | `vllm_ascend/cpu_binding.py` 顶部常量与架构检查 [C5] |
| `extend_numa`、`average_distribute`、A2/A3/950 建池与 `_allocate_default_roles` / `_allocate_ascend_950_roles` | `vllm_ascend/cpu_binding.py` 建池与分角色方法 [C6] |
| `bind_memory`（锚点 `cpu_pool[0]`）、`bind_threads`、`bind_npu_irq`（SQ/CQ 中断与 `irqbalance`）、`run_all` 与 `bind_cpus` | `vllm_ascend/cpu_binding.py` 执行落地段 [C7] |
| 默认启用动机、工具依赖、A2 `144-167`/`168-191` 与 A3 `640` 核设计算例、950 说明与归档参考 | 官方用户指南 [S9]、设计文档 [S10]、950 官方固定快照 [S11] 与本地归档参考 [S12] |
| `Ascend 910B3` 8 卡 `Qwen3-30B-A3B` 与单卡 `16 vCPUs` 回退 `global-slice` 实机日志标本 | 910B3 实测快照 8 卡回退段 [M13]、单卡 6 步绑定与降级日志段 [M14] |

**推导与待核边界**：上文 A2 `24 → 48 → 20` 核算法算例与 950 `2 × 8 = 16` 核需求为基于源码与设计文档的静态推导 [D]，具体拓扑核号属于算法教学示意设定 [A]。**待核三项**：① 具体机房服务器的真实 NUMA 拓扑与每卡亲和核（缺现场 `lscpu` 与 `npu-smi info -t topo` 输出）；② 开关绑核的端到端 A/B 延迟与吞吐对照实测数据（本站 `Ascend 910B3` 基线尚未收录开/关绑核同条件对照实验）；③ 现场容器对 `/proc/irq` 的写权限及停用 `irqbalance` 对同机其他业务的实际影响 [I]。
