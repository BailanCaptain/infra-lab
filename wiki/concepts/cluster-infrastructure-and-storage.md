---
id: cluster-infrastructure-and-storage
title: 大规模推理集群基础设施：机柜、双平面网络、共享存储与权重分发
type: concept
origin: direct
legacyAnchors:
  算一笔清晰账惊群效应thundering-herd与冷启动非-io-税: 并发耗时核算惊群效应thundering-herd与冷启动非-io-开销
  常见误解: 集群网络存储与拓扑边界核对
  生产边界与防坑速查表: 集群网络存储与拓扑边界核对
summary: >-
  补齐大模型推理集群的机房物理底座：从 42U 机柜功耗墙、Scale-up 与 RoCEv2 Rail-Optimized Clos 三平面隔离、昇腾 A2/A3/950DT 跨机预检与 RoCE MoE 约束，讲到四类存储惊群量化、910B3 冷启动实测及 NetLoader/RFork/拓扑调度闭环。
aliases:
  - 集群基础设施
  - 机房架构
  - 推理集群网络
  - ToR
  - Leaf-Spine
  - Clos 拓扑
  - Rail-Optimized
  - 轨优化
  - RoCEv2
  - PFC
  - ECN
  - DCQCN
  - 参数面网络
  - 业务面网络
  - 共享存储
  - NAS
  - NFS
  - 对象存储
  - 并行文件系统
  - Lustre
  - DeepSeek 3FS
  - 惊群效应
  - Thundering Herd
  - 拓扑感知调度
chapters:
  - '05'
order: 135
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/device_communicators/npu_communicator.py#L47-L61'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/connector.py#L73-L103'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/ascend_store_connector.py#L99-L130'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/__init__.py#L18-L20'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/netloader/netloader.py#L435-L463'
  - 'vllm-ascend@c09d3e20:vllm_ascend/model_loader/rfork/rfork_loader.py#L588-L620'
  - 'vllm-ascend@c09d3e20:examples/external_online_dp/README.md#L1-L41'
  - 'https://zhuanlan.zhihu.com/p/2095560295930508953'
  - 'https://e.huawei.com/cn/documents/products/computing/b0b253c4d5da4e05ba80a39e3dc65fd2'
  - 'https://www.hiascend.com/doc_center/source/zh/canncommercial/900/API/hcclug/hcclenvref_07_0005.html'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/pipeline_parallel.md#L417-L428'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/large_scale_ep.md#L11-L89'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L935-L950'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1392-L1462'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/quick_start/ascend_image/atlas-950dt.inc.md#L34-L48'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: hardware-devices
    kind: builds-on
    note: 单卡、整机与超节点的硬件边界在该页建立，本页向上扩展到整座机房的机柜、交换网络与共享存储底座
  - to: memory-hierarchy-and-data-movement
    kind: builds-on
    note: 单机内部 NVMe SSD、主机 DRAM、PCIe DMA 与 HBM 的逐级搬运由该页拆解，本页将其延伸至跨机柜集群存储与多平面网络
  - to: cann-hccl
    kind: builds-on
    note: 承接 CANN/HCCL 的机内与跨机通信语义，本页向下补齐 RoCEv2 无损以太网、Rail-Optimized Leaf-Spine 与物理机房布线底座
contradicts: []
updated: '2026-12-12'
---

单台 8 卡 Atlas A2 或 16 逻辑卡 Atlas A3 放进生产机房后，真正决定千卡推理集群稳不稳、扩容快不快的，不只是单卡算力，而是三套机房物理底座：机柜供电散热与超节点边界、物理隔离的多平面交换网络，以及抗得住百节点同时读几百 GB 权重的分布式存储体系。很多团队在单机把 `vllm serve` 跑得很顺，一上几十台节点就撞上“一扩容全集群卡死十几分钟”“跨机专家并行尾延迟飙升”或“突发 API 流量把远程直接内存访问（RDMA）通信拖垮”——根源几乎都藏在这三套物理底座里。

把整条集群基础设施链条的分工先摆清楚：单机板卡与芯片级存储搬运归 [硬件设备](hardware-devices.md) 与 [存储层级与数据搬运](memory-hierarchy-and-data-movement.md)；HCCL 通信域与运行期超时归 [CANN 与 HCCL](cann-hccl.md) 与 [昇腾运行时与调优](ascend-runtime-and-tuning.md)；多副本网关路由与健康探针护栏归 [多实例集群部署与路由](cluster-serving.md) 与 [容量与可靠性](inference-capacity-and-reliability.md)。**本页专讲机房级的机柜、网络平面、集群存储选型与昇腾跨机基础设施预检。**

```wiki-diagram
file: cluster-infra-plate-datacenter
```

看懂上面这张机房空间剖面，就能把“机柜—网络—存储”三张拼图放到同一坐标系里（也可直接打开 [3D 42U 算力机柜正面全览](#/hardware?level=0) 或切到 [42U 机柜「背面理线」视角观察竖装配电与机顶光纤汇聚](#/hardware?level=0&rear=1)）。

## 从单台服务器到千卡集群：42U 机柜、功耗墙与 ToR 汇聚

把单台服务器批量堆成算力集群，第一道物理约束不是高度，而是**机柜供电与散热密度（功耗墙）**：

- **42U 标准机柜（1U = 44.45 mm）**：机柜总安装高度约 1.87 米，顶部通常留出 2U–4U 放两台互为冗余的 **ToR（Top-of-Rack，机顶交换机）**，背面两侧挂两根互为备份的竖装 **PDU（配电单元）**，分别接机房 A/B 两路市电或高压直流母线。
- **为什么 42U 机柜常常“装不满”？** 传统风冷机房单机柜供电和冷通道散热上限常在 **15–30 kW** 附近。一台满载 8 卡风冷 AI 服务器（如 Atlas 800T A2 / DGX H100）整机功耗在 5–10+ kW 量级，因此一个风冷柜实际只能装 **2 到 4 台整机**，其余 U 位必须装盲板防止热风回流短路（注：本站 3D 机柜层默认填满是为了直观展示机柜物理尺度，不代表风冷机房满载配电上限）。
- **走向液冷与超节点（SuperPoD）**：随着单卡功耗跨过千瓦级、且大模型 MoE / 长上下文要求更多卡留在同一个高速互联域，新一代架构把单柜功耗推向 **60–130+ kW** 液冷时代——例如 [华为 Atlas 800I A3 的 10U 机箱正面（56 个灵衢口和 8 个 RoCE 口）](#/hardware?vendor=ascend&model=atlas-800i-a3&level=1) 通过灵衢统一总线（UB）交换柜扩展至超节点，而 [NVIDIA DGX GB200 NVL72 的 48U 参考机柜背面](#/hardware?vendor=nvidia&model=gb200-nvl72&level=0&rear=1) 直接在单柜内集成 18 台 1U 液冷计算托盘、9 台 NVLink Switch 托盘、竖装供回液歧管与无源铜缆背板。

## 三大网络平面与 Rail-Optimized Clos 拓扑

把多座机柜连成集群时，绝对不能让用户的 HTTP 请求、Kubernetes 监控心跳、磁盘拉权重和 NPU 之间的集合通信（HCCL 或 **NCCL**，NVIDIA 集合通信库）挤在同一张网卡与同一套交换机队列里。现代 AI 推理集群标配**三平面物理隔离**：

```wiki-diagram
file: cluster-infra-fig-three-planes-rail
```

### 1. Scale-up 域（机内与超节点高速互联）

单台服务器内 8 张卡之间走 **HCCS / NVLink**（芯片间高速互联总线），超节点进一步经 **灵衢统一总线（UB）/ NVLink Switch** 跨越单机箱把数十到数百张卡拉进同一个高带宽域。

**为什么高频张量并行（TP）必须锁在 Scale-up 域内？** 看一组真实的 `Ascend 910B3`（A2 代际）四卡机内 HCCS 微基准就明白了：在 `TP = 4` 下单次矩阵乘 `MatMulV3` 仅耗时 **`70.57 µs`**，可紧随其后的机内 HCCS 归约 hcom_allReduce_（`16 MiB` 输出张量，环网传输 `25.17 MB`，实测带宽 `17.63 ~ 17.93 GB/s`）就要花掉 **`522.66 ~ 525.10 µs`**，且算通重叠为 `0.0 µs`（详见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）。连机内直连都已由通信主导，一旦把逐层同步的 TP 跨到普通以太网或长跳数交换网，延迟会被进一步放大。

### 2. Scale-out 参数面（RoCEv2 + Rail-Optimized Clos）与昇腾代际差异

跨节点执行 **MoE 专家并行（EP）**、**流水线并行（PP）** 或 **PD 分离**（Prefill 预填充与 Decode 解码拆池部署）的 KV 传输，走的是独立参数面 **RDMA**（远程直接内存访问）高速网（参见 [CANN 与 HCCL](cann-hccl.md)）。在昇腾集群上，不同硬件族的跨机形态与硬边界必须分清：

- **Atlas A2（`0..7`）**：机内走 HCCS，跨机走 200GE / 400GE **RoCEv2** 直出光口。**关键拓扑红线**：在 `v0.30.0` 下，跨机经 RoCE 部署 MoE 模型时**不能同时开启 `PP > 1` 与 `DP > 1`**（底层 `MoeDistributeDispatch` 通信路径尚不支持该组合拓扑），跨机 RoCE MoE 务必固定 `PP = 1` 或 `DP = 1`。
- **Atlas A3（`0..15` 双裸片超节点）**：单节点露出 16 个逻辑设备（8 颗物理双裸片 NPU），同超节点内机内与跨机均走 **HCCS / 灵衢 UB** 高速互联（用 `hccn_tool -i <0..15> -vnic -g` 查虚拟网卡 IP、`-hccs_ping -g sdid <对端SDID>` 测跨机 HCCS 连通，并用 `npu-smi info -t spod-info -i <0..7> -c <0|1>` 逐物理卡核对双裸片 `superpodid` 与 `SDID`；纯超节点 HCCS 组网下未接线的 RoCE 端口显示 `DOWN` 属正常）。
- **Atlas 950DT（A5 系列镜像）**：`v0.30.0` 官方容器启动模板除常规 `/dev/davinci*`、`/usr/local/dcmi` 与 `npu-smi` 外，还显式挂载 `/usr/local/Ascend/driver/tools/hccn_tool` 供跨机链路诊断；自 `v0.34.0+` 起，950DT 迁移为 UB 网络预检命令 `urma_admin show` 与 `urma_ping`（见 [CANN 与 HCCL](cann-hccl.md#开箱环境核验启动配方与建链排障)）。

在 RoCEv2 参数面交换网上，有两项必须配齐的底层设计：

- **无损以太网三件套（RoCEv2 + PFC + ECN/DCQCN）**：RoCEv2 将 RDMA 封装在 UDP/IP 报文中（UDP 目的端口 `4791`），跑在标准三层 Leaf-Spine 交换网上。RDMA 极度怕丢包——哪怕丢一个包，Go-Back-N 重传就会拉爆全组尾延迟，因此交换机须协同配两道防线：
  1. **ECN（显式拥塞通知）+ DCQCN（主动温柔降速）**：交换机队列水线刚抬头就在 IP 头打拥塞标记，接收端网卡回发 **CNP（拥塞通知包）** 让发送端主动降速；
  2. **PFC（IEEE 802.1Qbb 优先级流量控制，链路级兜底刹车）**：突发流量（如 All-to-All 集中涌入）逼近缓冲区红线时，交换机向上游发 PAUSE 帧短暂暂停该优先级队列保零丢包。**关键陷阱**：只开 PFC 不调 ECN，暂停帧会逐跳反压蔓延成“PFC 暂停风暴”甚至死锁，生产网必须把参数面放在独立无损优先级队列并开启 PFC 死锁检测恢复。
- **Rail-Optimized（轨优化）Leaf-Spine Clos 拓扑**：标准两层 Clos 网络由 **Leaf（叶交换机）** 和 **Spine（脊交换机）** 全互联构成。每台 8 卡节点拥有 8 个独立参数面网口，**轨优化布线把同 Pod 内所有服务器的 `NPU #0` 连进 `Rail Leaf #0`、`NPU #1` 连进 `Rail Leaf #1`……以此类推**。同 Pod / 同 Rail Leaf 组内跨节点的同号卡通信只需经过 **1 台 Rail Leaf** 一跳直达，不占 Spine 带宽；跨不同号卡的 All-to-All 流量或跨 Pod / 跨 Leaf 组流量则经 Spine 转发（配合交换机自适应路由缓解静态哈希极化）。

### 3. 业务控制面与存储面（独立主机网卡）

挂载在宿主机 CPU 侧的普通以太网口负责**前端业务与控制面**（用户 OpenAI API 流量、前缀路由网关 `/load`、**ZMQ**［ZeroMQ］`KVEvents`、K8s 探针与 Prometheus 指标）以及**存储面**（挂载共享存储读权重与外置 KV 落盘），并另配带外 **iBMC / IPMI** 管理口专管服务器上下电与硬件告警。与参数面物理隔离后，突发大图请求或日志采集飙升绝不会触发参数面的 PFC 流控反压。

## 现代推理集群里的存储体系：为什么普通 NAS 扛不住百节点并发拉权重

搭完计算节点与交换网，另一个最常被低估的组件是**集群存储**（单机内部从本地 SSD 经主机内存 DRAM 与 PCIe 搬入显存 HBM 的细节见 [存储层级与数据搬运](memory-hierarchy-and-data-movement.md)）。传统 Web 容器镜像只有几百 MB，挂普通 **NAS（网络附加存储，NFS / SMB）** 放配置绰绰有余；但大模型 `.safetensors` 权重动辄 `140 GB` 到 `600+ GB`，还要支撑弹性扩容时几十台节点同时冷启动，甚至承载跨节点外置 KV 缓存落盘。

```wiki-diagram
file: cluster-infra-plate-storage-herd
```

### 四类集群存储横向对比

| 存储形态 | 代表技术 / 协议 | 核心优势 | 典型瓶颈与限制 | 推理集群里的最佳定位 |
| --- | --- | --- | --- | --- |
| **本地 NVMe SSD** | 节点内置高速固态盘（单盘 3–14 GB/s，多盘阵列可达 20–50+ GB/s） | 带宽独占、延迟最低（数十 µs）、无网络竞争 | 节点间不共享；扩容新机须提前预热或同步镜像 | **节点热缓存层**（预热热门模型权重 + 本地 KV 卸载盘） |
| **通用 NAS** | NFSv3/v4、SMB 单/双控存储网关 | **POSIX**（标准文件系统接口）即挂即用、运维简单、适合配置与小团队共享 | 单网关出口带宽与元数据锁上限低；**百机同时读权重必触发惊群效应** | 小规模开发集群、配置/词表/轻量 LoRA 适配器目录 |
| **对象存储** | S3 / 华为云 OBS（HTTP/REST 分片并发） | 容量近乎无限、每 TB 成本最低、天然高持久多副本 | 非原生低延迟 POSIX 挂载；直拉受业务网出口与单桶限流约束 | **全局模型冷源主仓库**（配合预热器异步分发到本地或并行存储） |
| **并行文件系统 / AI 专用存储** | Lustre、OceanStor Pacific、**DeepSeek 3FS** | 同一文件切块条带分布到几十上百台存储节点，经 RDMA 聚合出百 GB/s 至数 TB/s 吞吐 | 建造成本与运维复杂度高于 NAS，需配套高速存储网 | **大规模推理共享权重底座 + 外置 KV 落盘池**（如 3FS-KV / **UCM**［统一缓存管理器］磁盘层） |

> **以 DeepSeek 生产实践中的 3FS 计算存储分离为例**：将持久化共享存储独立于计算集群部署后，多个 Prefill 实例不必绑定原计算节点，就能直接从独立分布式文件系统经高速网络读取可复用的历史分页 `Block KV`（再经主机内存换入设备显存），从根本上避开单网关 NAS 的出口争抢。三层缓存归属与命中等待拆解见 [DeepSeek 生产实践](deepseek-serving-case.md#计算拆开以后为什么还把存储独立出来)。

### 并发耗时核算：惊群效应（Thundering Herd）与冷启动非 I/O 开销

假设一次流量洪峰或滚动发版需要 **64 台节点**同时冷启动一个约 `140 GB`（示意，相当于 70B 参数 BF16 权重体积）的模型：

- **挂在 `10 GB/s` 单出口通用 NAS 上**：单台机器测试时 `140 GB ÷ 10 GB/s = 14 s`，看起来很快；但 64 台同时开读时，每台实际只能分得 $10\text{ GB/s} \div 64 \approx 0.156\text{ GB/s}$，纯读权重时间下界直接暴涨到：

$$t_{\text{NAS-64}} = \frac{140\text{ GB} \times 64}{10\text{ GB/s}} = 896\text{ s} \approx 15\text{ 分钟}$$

如果此时 Kubernetes 的 `startupProbe` 宽限只设了 5 分钟，第 5 分钟所有 Pod 会同时被误杀重启、接着再次一起冲向 NAS 读盘，陷入**“超时重启 → 再次抢盘”的雪崩死循环**（探针与冷启动时序详见 [多实例集群部署与路由](cluster-serving.md#长冷启动录图期的-health-探针护栏)）。

```wiki-diagram
file: cluster-infra-fig-storage-scaling
```

还要记住一个实机事实：**读完磁盘权重只是冷启动的第一段。** 根据 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)，即便权重已在本地高速盘，冷启动仍须支付多项不可忽略的非 I/O 时间开销（以下三项采自不同独立子实验，不可直接串联相加为单次冷启动拆解）：① 独立八进程导入实验测得预编译 `.pyc` 字节码可将导入耗时从 **`24.311 s` 压到 `12.598 s`**（省 `11.713 s`）；② 独立首次懒加载微基准测得权重转分形排布 `npu_format_cast(NZ)` 耗时 **`7.1618 s`**（二次仅 `0.0007 s`）；③ `Qwen3-8B`（`weight_nz_mode=0`）完整冷初始化耗时达 **`95.83 s`**（对比 [Sleep Mode](sleep-mode.md) 唤醒 `2.482 s` 快 `38.61×`）。规划集群 `startupProbe` 时，务必把「并发读盘耗时 + 导入与格式转换 + ACL Graph 录图」加总计算。

## 把冷启动压到秒级：权重分发、拓扑调度与跨机预检

真正成熟的大规模推理集群按“冷热分层 + 旁路快载 + 拓扑调度 + 跨机预检”四步闭环落地：

1. **三层存储分工**：冷源权重统一托管在**对象存储（OBS/S3）**保持久与版本回滚；在线集群通过**并行文件系统**（或 DaemonSet 异步预热到各节点**本地 NVMe SSD**）承接首次拉起；小文件配置与日志放普通 NAS。
2. **弹性扩容走实例间高速旁路（绕开共享存储）**：当线上已有热实例在跑、只需按秒级弹出新副本接洪峰时，直接绕过磁盘——
   - **[NetLoader](netloader-guide.md)**：新实例经显式配置的已有实例地址建临时 HCCL 通信组，直接从热 NPU 显存逐张量拉取已切分好的分片权重；
   - **[RFork 权重快载](rfork.md)**：由 Planner 撮合种子实例并管理租约，新实例登记内存并核验清单后，经高速互联按地址分批零拷贝接管热权重。
3. **存储底座复用为外置 KV 池**：借 **[KV Pool](kv-pool.md)**（`AscendStoreConnector`）或 **[UCM](ucm.md)** 把超出显存与主机内存的长对话/系统前缀 KV 落到分布式磁盘池，跨实例复用历史 Prefill 计算。
4. **Kubernetes + 拓扑感知调度（Topology-Aware Scheduling）**：配合 **Volcano** 等批/拓扑感知调度器与昇腾 Device Plugin，按 **超节点域（SuperPoD）→ 同 Leaf 机柜组 → 同 Spine 域** 的亲和层级编排 Pod，把最重的集合通信留在最短物理跳数内。

### 昇腾跨机集群上线前链路预检（复制即查）

在多机拉起 `vllm serve` 前，先按硬件族逐项验通物理口、参数面 IP 与跨机连通性（以下命令无行尾干扰注释；Atlas A2 RoCE 端口须全为 `UP` 与 `success`，Atlas A3 纯超节点 HCCS 组网下未接线的 RoCE 端口显示 `DOWN` 属正常，应以 `spod-info` 与 `-hccs_ping -g sdid` 为准）：

```bash
# 1. Atlas A2（单机 8 卡 0..7）：查对端交换机口、链路状态、健康度与参数面 IP
for i in {0..7}; do hccn_tool -i $i -lldp -g | grep Ifname; done
for i in {0..7}; do hccn_tool -i $i -link -g; done
for i in {0..7}; do hccn_tool -i $i -net_health -g; done
for i in {0..7}; do hccn_tool -i $i -ip -g; done
# 跨机 RoCE 连通测试（将 <PEER_NPU_IP> 替换为对端同轨卡 IP）
for i in {0..7}; do hccn_tool -i $i -ping -g address <PEER_NPU_IP>; done
```

```bash
# 2. Atlas A3 超节点（8 颗物理双裸片 NPU = 16 逻辑设备）：查虚拟网口、超节点域 ID 与 HCCS 跨机连通
for i in {0..15}; do hccn_tool -i $i -vnic -g; done
# npu-smi -i 遍历物理卡 0..7，-c 0/1 查双裸片 superpodid 与 sdid（共 16 个逻辑设备）
for i in {0..7}; do npu-smi info -t spod-info -i $i -c 0; npu-smi info -t spod-info -i $i -c 1; done
# 超节点跨机 HCCS 连通测试（传对端 SDID；若接 RoCE 平面再另用 -link -g 与 -ping -g address）
for i in {0..15}; do hccn_tool -i $i -hccs_ping -g sdid <PEER_SDID>; done
```

- **核对要点**：① A2 `lldp` 结果应确认同号卡接入对应 Rail Leaf；② A3 超节点须核对同并行组各卡的 `superpodid` 一致并记录对端 `sdid` 供 `-hccs_ping -g sdid` 探测；③ 容器侧按业务面/控制面网卡显式隔离 `GLOO_SOCKET_IFNAME`、`TP_SOCKET_IFNAME` 与 `HCCL_SOCKET_IFNAME` / `HCCL_IF_IP`（完整多平面变量配置见 [CANN 与 HCCL](cann-hccl.md) 与 [环境准备与服务启动](ascend-env-and-serve.md)）。

## 集群网络、存储与拓扑边界核对

按线上排查成本与事故爆炸半径从高到低收束六条集群物理底座红线：

| 常见误判 / 生产坑点 | 事实与物理边界 | 工程处置要点 |
| --- | --- | --- |
| **跨机 RoCE 跑 MoE 时同时开启 `PP > 1` 与 `DP > 1`** | `v0.30.0` 下 `MoeDistributeDispatch` 通信路径不支持跨机 RoCE 同时叠开 PP 与 DP 的组合拓扑 | 跨机 RoCE 部署 MoE 务必固定 `PP = 1` 或 `DP = 1`，或移入 A3 超节点域评估 |
| **“单机测 NAS 读权重只要 14 秒，上线 64 台机器也差不多”** | 单机独占网关出口带宽；64 机并发冷启动均分出口并放大元数据锁竞争，纯 I/O 下界暴涨至 `~896 s`（15 分钟），叠加 `.pyc`/NZ/录图极易触发 `startupProbe` 雪崩重启 | 冷源存 OBS/S3，热启动改并行文件系统（Lustre/3FS）或本地 NVMe 预热，弹性扩容叠用 NetLoader / RFork |
| **“把以太网换成 400G 交换机就能直接跑 RoCEv2 无损集合通信”** | 带宽大不等于零丢包；RDMA 微突发丢包触发 Go-Back-N 重传拉爆尾延迟，单开 PFC 不调 ECN 会诱发暂停风暴死锁 | 在网卡与交换机端协同配无损优先级队列、ECN/DCQCN 主动降速、PFC 兜底与死锁检测恢复，并与业务/存储面物理隔离 |
| **把高频 TP 跨出 Scale-up 域，或业务网与参数面共用网卡** | `910B3` 机内 `TP=4` HCCS 归约单次已达 `522.66~525.10 µs`（`0.0 µs` 重叠）；跨普通以太网切 TP 或混跑业务流量会成倍拖慢每层同步 | 高频 TP 锁在单机 HCCS / 超节点 UB 域内；业务 API、存储 I/O 与参数面 RDMA 三平面物理隔离 |
| **“一个 42U 机柜够放 10 台 4U 服务器，机房就能塞满 10 台”** | 装机密度首先受限于供电散热功耗墙；传统 15–30 kW 风冷机柜常仅能装 2–4 台高功耗 AI 整机，余位须装盲板防热风回流 | 按配电与风/液冷能力规划单柜台数，高密集群转向液冷机柜与超节点（SuperPoD） |
| **“有了超节点和高速网络，K8s 把 Pod 随便分到哪台机都行”** | 超节点域与 Rail Leaf 均有物理边界；把同一并行组拆散跨超节点或跨 Spine 域，跨边界带宽陡降 | 启用 Volcano 等拓扑感知调度器与昇腾 Device Plugin，按超节点 → 同 Rail Leaf → 同 Spine 亲和排布 |

## 对照源码

### 源码位置

本节汇总 `vllm-ascend@c09d3e20`（`v0.30.0` 主基线）中承接参数面通信、PD 分离传输、外置 KV 存储池与跨实例权重快载的源码入口、官方多机约束及真机数据（四版本演进对比见上方版本切片）：

- **参数面与 PD / KV 池连接器**：`NPUCommunicator` 经 HCCL 承接机内与跨机通信域 [C1]；PD 分离跨节点高速 KV 传输模块化基类 `MooncakeBaseConnector` 位于 `kv_p2p/mooncake/connector.py` [C2]；外置 KV 存储池连接器 `AscendStoreConnector` 位于 `kv_pool/ascend_store/ascend_store_connector.py` [C3]。
- **跨实例热权重旁路与多机编排**：NetLoader 注册与网络热加载入口见 `netloader/__init__.py` 与 `netloader.py` [C4][C5]；RFork 零拷贝加载入口见 `rfork_loader.py` [C6]；多机外部 DP 协同示例见 `examples/external_online_dp/README.md` [C7]。
- **官方多机约束与预检文档**：跨机 RoCE MoE 禁同开 PP 与 DP（`MoeDistributeDispatch` 限制）见 `pipeline_parallel.md` [S11]；Atlas A2（HCCS+RDMA，`0..7`）与 A3（跨机 HCCS，`0..15`、`vnic`、`spod-info`、`hccs_ping`）物理层要求与 `hccn_tool` 预检见 `large_scale_ep.md` [S12]；Atlas 950DT 容器显式挂载 `/usr/local/Ascend/driver/tools/hccn_tool` 见 `atlas-950dt.inc.md` [S15]；DeepSeek 3FS 计算存储分离实践 [S8]、Atlas 800T A2 `8×200GE` RoCE 直出规格 [S9] 与 CANN HCCL 参数面网卡隔离参考 [S10]。
- **真机实测与推导边界**：`Ascend 910B3` 四卡机内 HCCS `TP=4` 微基准（`MatMulV3 70.57 µs`、HCCS 归约 `hcom_allReduce_` `522.66~525.10 µs`、边样本 `17.63~17.93 GB/s`、`0.0 µs` 重叠）见实测基线 [M13]；独立八进程 `.pyc` 导入实验（`24.311s → 12.598s`）、独立首次 `npu_format_cast(NZ)` 微基准（`7.1618s`）与 `Qwen3-8B`（`weight_nz_mode=0`）完整冷启动（`95.83s` vs 唤醒 `2.482s`）见实测基线 [M14]；64 节点 `140 GB` 模型权重体积与 `10 GB/s` NAS 为教学示意设定 [A]，对应 `896 s` 惊群耗时为纯 I/O 下界静态推演 [D]。
