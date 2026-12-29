---
id: engram-conditional-memory
title: Engram 条件记忆：N-gram 哈希查表与 Host DRAM / RDMA 共享
type: concept
origin: direct
summary: >-
  Engram（条件记忆表）把海量只读短语知识放进按相邻词元（N-gram）哈希检索的巨型查表层里：单步推理只触达极少数命中行，昇腾因此能将数百 GiB 静态大表卸载到宿主机主存（Host DRAM）甚至跨实例共享池，把昂贵的 NPU 板载显存（HBM）留给主干权重与动态 KV cache。
aliases:
  - Engram
  - Engram CPU offload
  - dp_shared_memory
  - engram-config
  - 条件记忆表
  - Engram 条件记忆
  - Conditional Memory
  - N-gram 哈希记忆
  - shared_engram
  - Shared Engram
  - EngramConfig
  - embedding_across_dp
  - ETP
  - EDP
  - Host UVA
  - HOST_UVA
  - HostUvaBuffer
  - SharedUvaBuffer
  - aclrtHostRegisterV2
  - HIXL
chapters:
  - '09'
order: 1
sources:
  - 'https://arxiv.org/html/2609.19969v1'
  - 'vllm@62d4bc3c:vllm/config/engram.py#L34-L133'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_engram_config.py#L17-L39'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/parallel_state.py#L88-L139'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/hash_state.py#L31-L106'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/parallel.py#L25-L99'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/embedding.py#L105-L188'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/embedding.py#L558-L629'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/npu.py#L158-L205'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/layer.py#L14-L60'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/triton/docs/engram.md#L1-L36'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L672-L677'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1154-L1169'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L810-L828'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/embedding.py#L61-L95'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/embedding.py#L275-L302'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/shared_engram.md#L108-L185'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/shared_engram_rdma.md#L61-L82'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/rfork/local_weights.py#L22-L97'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L501-L563'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L624-L659'
  - 'vllm-ascend@4fdaeb39:docs/source/tutorials/models/DeepSeek-V4.1-Flash.md#L1682-L1692'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/npu.py#L343-L404'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/shared_rdma.py#L27-L52'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L403-L422'
verified:
  - releases/v0.34.0
evidence: C
legacyAnchors:
  host-dram-卸载机内共享与-npu-并行组etp--edp: 记忆表放哪最划算host-dram-卸载机内共享与跨实例共享池
  常见误解: 主机内存卸载与跨实例共享边界核对
  生产边界与防坑速查表: 主机内存卸载与跨实例共享边界核对
relations:
  - to: deepseek-v4-1-flash
    kind: builds-on
    note: DeepSeek-V4.1-Flash 整机结构与 CED / CSA2 / Engram 三类内存开销的分工背景
  - to: deepseek-serving-case
    kind: builds-on
    note: 跨实例 P/D 部署下 Engram 与 KV 传输、连接器拓扑如何配合
  - to: kv-cache-cpu-offload
    kind: alternative-to
    note: 同样占用宿主机内存，但一个是只读模型参数表、一个是每请求动态 KV 历史
  - to: rfork
    kind: builds-on
    note: v0.34.0 起 RFork 快载如何单独加载、豁免并释放 Engram 主机内存表
  - to: cann-hccl
    kind: builds-on
    note: HCCL 设备通信与 Gloo 主机协调组在 ETP / EDP 分组中的职责差异
  - to: model-runner-v2
    kind: builds-on
    note: 从 MRV2 的空闲副本陪跑理解主机卸载为何会自动启用机内共享
  - to: cpu-binding
    kind: builds-on
    note: Engram 启用主机内存卸载时绑核须跳过 NUMA 页迁移（migrate_memory=False），避免破坏锁页映射
  - to: host-memory-and-hugepages
    kind: builds-on
    note: SharedUvaBuffer 借助 POSIX /dev/shm、MADV_HUGEPAGE 透明大页提示与 aclrtHostRegisterV2 锁页建立主机底座
  - to: sleep-mode
    kind: conflicts-with
    note: A3 跨实例 shared_engram 与 Sleep Mode 互斥，不能在同一消费实例上同时启用
contradicts: []
updated: '2026-12-29'
---

想像一位参加开卷考试的学者：他不会把几百卷大百科全书硬背进工作脑海里，每说一个字就把整套书从头翻一遍；他只把严密的推理回路留在手边，遇到特定地名、术语或固定搭配时，直接翻索引直奔书桌上那几行。**Engram（条件记忆表，Conditional Memory）** 正是把这套分工搬进了大模型：它在模型主干的少数指定层里挂上一张巨大的只读知识词典，每推理到一个 **token**（词元编号），就拿它和前面紧挨着的几个词元拼成 **N-gram**（连续多个相邻词元的短语窗口）算哈希行号，从上亿行大表里精准抽出寥寥几行向量，经门控按需融进当前思考状态。

把海量静态事实交给查表，而不是塞进每步必乘的计算矩阵，昇腾推理引擎就能顺势把高达数百 GiB 的只读大表从紧缺的板载高带宽显存（**HBM**，High Bandwidth Memory）搬到宽裕的宿主机内存（**Host DRAM**，服务器主板上的大容量内存条）甚至跨机共享池里。动身看细节前，先在脑中把三项完全独立的内存开销分开：第一，**静态底存**是所有请求共用的只读模型参数表；第二，**动态键值缓存（KV cache）** 是每条请求随上下文不断增长的私有历史，卸载 Engram 不会顺带搬走它（动态历史卸载见 [KV Cache CPU 卸载](kv-cache-cpu-offload.md)，整机三项内存分工见 [DeepSeek-V4.1-Flash](deepseek-v4-1-flash.md)），也不免除主干权重与算子的 HBM 占用；第三，**单步查表产物**只包含本步命中的极少数行，反量化写回 HBM 算完即复。在 [Atlas 800T A2 的 3D 视图](#/hardware?level=2)中，可以对照上层主板的内存条和下层载板的 8 个 NPU 模组。

```wiki-diagram
file: engram-specimen-dram
```

## 为什么大表不塞进计算权重，而改用 N-gram 哈希查表？

常规大模型无论生成多简单的常识，每一步前向都必须把整层密集矩阵——注意力投影、前馈网络（**MLP**）或路由选中的混合专家（**MoE**）权重——整块搬进计算单元乘一遍。如果靠把这些矩阵越做越胖来硬记人名、代码惯用法或百科短语，显存占用和每步搬运带宽就会一起暴涨。**Engram 换了一条更轻巧的思路：只把只读“词典”做大，不增大每步参与矩阵乘的参数量。** 它只插在模型配置指定的少数层（`engram_layer_ids`）里，每层按多个独立查表分支（哈希头）建表，每步只需按短语窗口上限（`engram_max_ngram_size`，如 2-gram、3-gram）做一次极稀疏的随机查行。

```wiki-diagram
file: engram-fig-lookup-flow
```

顺着上图，一个批次在单个 Engram 层里要走完四步接力：

1. **拼出相邻前文并算出短语哈希。** 遇到新词元时，系统先凑齐它前面紧邻的词元编号——来源依次包括当前批次块里的前文、跨步保留的回看缓冲（`lookback`）以及可选的滑动窗口注意力（**SWA**，Sliding Window Attention，只保留近期局部窗口的注意力结构）槽位。这里藏着一个很现实的防错机制：如果前文里夹着图片占位符等非文本“死标记”（`engram_dead_mask`），拼接会当场截断，防止把图片编号和后面文字硬拼成毫无意义的跨模态假短语；批次里的空位与填充槽直接填 `-1`，绝不串读旁边其他请求。最终由 `AscendNgramHashState` 产出一张 32 位整型行号表，形状为 `[tokens, num_layers, (max_ngram - 1) * num_heads]`。
2. **决定是否跨副本汇集行号。** 如果一台机器上同时跑了多个数据并行副本，且表头是跨副本拆开的——也就是启用了 **EDP**（Engram Data Parallel，跨数据并行与上下文并行副本切分记忆表的分组）**且未开启机内共享**——各副本就得先做一次全收集（**All-Gather**），把彼此要查的哈希行号拼在一起，再各自负责自己手里那段表头。反过来，单副本部署、纯张量并行（**TP**，把单个副本的权重与表头横切给多张卡）驻留显存，或者开启了机内共享让同机副本直接共读同一份主机表时，**这一步直接跳过，不触发跨副本通信**。
3. **按头分片查行并现场反量化。** 整层的全部哈希头均匀分给参与分片的卡，每张卡只盯自己那 `local_heads` 个连续头段。由自定义加速卡算子框架 **Triton** 编写的查找核按 `(token, head)` 逐行取数，越界或 `-1` 无效行号直接填 0。表里的数据通常压缩存放以省容量——支持 16 位脑浮点（**BF16**）、每 32 个数配一组 32 位浮点缩放尺的 8 位整数（**INT8**），以及昇腾 950（代号 **A5**）原生支持的微缩 8 位浮点（**MXFP8**，每 32 项共用 1 字节 **E8M0** 纯指数缩放尺）。**无论整张大表躺在 HBM 还是 Host DRAM 里，每步只有真正命中的极少数行会被还原成 `BF16` 写进板载显存。**
4. **拼齐所有表头并经门控融回主干。** 若前面按 `EDP` 跨副本拆了表，此时先做一次全交换（**AllToAll**）把查到的命中行按归属发回原请求所在的副本；若单个副本内部还用了 `TP > 1`，即使开启 `cpu_offload`，查完命中行后仍要做一次卡间 `All-Gather`（`tensor_model_parallel_all_gather`）拼齐本副本的全部表头。最后 `AscendEngram` 用极轻量的线性层（`wkv`）把查回来的记忆向量投影成键和值，结合当前层的隐藏状态算出一个门控开关，把真正有用的记忆按权重加回残差流。在 NPU 上，A5 的无旋转路径调用 `fused_engram_gate`，A3 的旋转权重路径调用 `fused_engram_gate_a3`。两条路径分别检查对应的门控能力。A5 的 `RUNTIME_CUSTOM_OPS` 只表示硬件允许运行时自定义算子，不能据此推断门控一定融合。

口说无凭，我们用一组教学示意数字感受一下“静态大表”与“单步实际读取”之间有多悬殊。假设某层有 $H = 4$ 个哈希头，每头 $2.5 \times 10^7$ 行（整层共 $10^8$ 行），每头向量宽 $d = 256$，按组宽 32 的 `INT8` 存放（每行 256 B 量化码加 32 B 缩放尺，合计 $288\text{ B}$）。整层静态底存高达 $10^8 \times 288\text{ B} \div 1024^3 \approx 26.82\text{ GiB}$；但如果本步只处理 $T = 8$ 个词元，每个词元每头命中 1 行：

| 维度 | 整表静态底存 | 本步实际查表命中量（示意） | 关键差异 |
| --- | --- | --- | --- |
| 行数 | $100{,}000{,}000$ 行（$4$ 头合计） | $8 \times 4 = 32$ 行 | 每步只触达千万分之三的条目 |
| 数据量 | $10^8 \times 288\text{ B} \div 1024^3 \approx \mathbf{26.82\text{ GiB}}$ | $32 \times 288\text{ B} = \mathbf{9{,}216\text{ B}}$（反量化 `BF16` 为 **16 KiB**） | 访存极度稀疏，按命中行线性计费 |
| 归属与生命周期 | 模型只读权重，所有请求共用 | 结果仅供本步使用，算完即复 | 不像 KV cache 随上下文持续累积 |

正因为这张表同时具备**体量极大、单步只碰零星几行、且全程只读不写**三大特征，把它硬塞进寸土寸金的 NPU HBM 极不划算。只要能让 NPU 在不搬运整表的前提下直接按行读取 Host DRAM，就能把几百 GiB 的宝贵显存完整腾出来，专供每步必算的主干权重和长文 KV cache。

## 记忆表放哪最划算：Host DRAM 卸载、机内共享与跨实例共享池

把大表搬离板载显存并不是“一刀切”的开关。按显存预算、宿主机内存余量以及集群规模，昇腾上的 Engram 形成了四档由简到繁的放置方案：

```wiki-diagram
file: engram-specimen-sharing
```

### 1. 本机 Host DRAM 卸载：为什么不用把整表搬回 NPU？

很多人听到“把表放进 CPU 内存”，第一反应是“难道每步都要先把几百 GiB 拷贝回 NPU，或者让 CPU 代算吗？”都不是。开启主机卸载（`--engram-config '{"cpu_offload":true}'`）后，`AscendParallelEngramEmbedding` 会绕开 HBM，改由 `HostUvaBuffer` 在宿主机内存里直接开出整表空间，借助 **UVA**（Unified Virtual Addressing，主机与设备统一虚拟寻址——把锁死物理页的主机内存直接编进 NPU 可见地址空间）让计算卡跨总线按行直读。

具体落地分为三小步：先通过昇腾异构计算软件栈 **CANN** 的 `aclrtMallocHost` 分配主机内存，再调用 `aclrtHostRegisterV2` 把这片内存钉死在物理内存条里不许被操作系统换出，最后用 `aclrtHostGetDevicePointer` 拿到 NPU 能直接访问的设备侧基址（宿主机锁页限额、`memlock` 与 `/dev/shm` 配置见[主机内存、大页与 IPC 稳态](host-memory-and-hugepages.md)）。此外，由于双路或多路服务器采用 **NUMA**（Non-Uniform Memory Access，非统一内存访问——每颗 CPU 插槽直连各自本地内存条的分区架构），常规的 [CPU 绑核](cpu-binding.md) 会顺带把进程内存页搬迁到就近节点；为了防止搬页踩坏已经注册给 NPU 的锁页映射，昇腾在启用 Engram 主机卸载时会自动传入 `migrate_memory=False` 跳过整进程页迁移。

还有一个极易忽略的工程细节：数亿行大表的总字节数轻轻松松超过 32 位整型上限，如果查找核用单个 32 位偏移去算行地址就会直接溢出。因此 `npu.py` 把整张表按每块 $2^{22} = 4{,}194{,}304$ 行（`CHUNK_ROWS = 1 << 22`）切成若干大块，把各块的首地址做成一张**分块设备指针表**发给 NPU。前向执行时，Triton 核 `gather_dequantize_host_uva` 拿着这张小指针表直接按行号跳到主机内存里的对应行，现场反量化成 `BF16` 写进 HBM——既不做整表主机到设备（H2D）拷贝，也不必劳烦 CPU 插手查表。

### 2. 机内共享（`dp_shared_memory`）与 `etp` / `edp` 分组、多流重叠

单副本开完 `cpu_offload` 已经省下了显存，但一旦在一台服务器上并行跑起 $D$ 个数据并行（DP）副本，麻烦又来了：以 $D = 4$ 为例，如果按 4 份独立全表各自建一份 `HostUvaBuffer`，一张 $E = 200\text{ GiB}$ 的表理论上就会占到 $D \times E = 800\text{ GiB}$ 主机内存，极易撑爆宿主机容量。

解决这个问题的核心是把“计算用设备通信组”和“共享用主机协调组”拆开。多卡多副本场景下，Engram 涉及两套分布式分组（底层差异见 [CANN 与 HCCL](cann-hccl.md)）：

| 通信组 / 选项 | 底层通信后端 | 实际分工 | 适用前提与取舍 |
| --- | --- | --- | --- |
| `etp`（`embedding_across_dp=true`） | **HCCL**（昇腾设备高速集合通信） | 跨 `TP × DP` 联合切分嵌入表（`v0.34.0` 起在 `PCP > 1` 时重建真实 `TP × DP` 组） | 缩小单卡分片，但每步新增跨 DP 通信；不支持弹性 EP |
| `edp`（`dp_shared_memory=false`） | **HCCL**（启用设备通信器） | 把哈希头按同机 `DP × PCP` 拆给各副本，每步先 `All-Gather` 汇集哈希，再 `AllToAll` 交换命中行 | 要求层内哈希头总数能被 `TP × EDP` 整除 |
| `edp`（`dp_shared_memory=true`） | **Gloo**（CPU 主机侧轻量协调） | 只在启动时交换共享内存段名与加载完成信号；运行期各副本直接读取同一份主机表 | 查表层视 `dp_size = 1`，**彻底免除每步 EDP 通信**并解除跨 DP 整除限制 |

开启 `dp_shared_memory` 后，同机领导进程通过 `SharedUvaBuffer` 在 Linux 的 `/dev/shm` 里开辟一份 **POSIX**（可移植操作系统接口）跨进程共享内存段，同时尝试用 `MADV_HUGEPAGE` 提示内核启用透明大页（**THP**，用 2 MiB 大页减轻海量页表查找开销）；其余同机副本直接挂接同一段内存并各自调用 `aclrtHostRegisterV2` 注册映射，相对 $D = 4$ 份独立全表的理论占用把主机底存从 $4E$ 压回 $1E$。须注意失败行为：**若容器未配置 `--ipc=host` 或 `/dev/shm` 空间不足导致共享内存段创建或挂接失败，源码会直接抛出 `Engram shared-memory initialization failed` 启动报错，绝不会静默回退为每个 DP 副本各拷一份整表**。同样，机内共享省下的是 Host DRAM 静态容量与启动加载时间；运行期各 DP 副本处理的词元不同，各自 NPU 仍要独立发起查表、反量化与副本内 TP 拼头，跨总线读取带宽需求仍随活跃副本数叠加。

用一台 Atlas A3 的 `DP4 × TP4` 举例。假设按非共享路径拆表，`24` 个哈希头分给 `16` 个分片会余下 `8` 个头，无法均分。开启机内共享后，只需在副本内按 `TP4` 切分，每卡正好负责 `6` 个头。

在 `v0.34.0` 的[二代模型运行器（MRV2）](model-runner-v2.md)中，空闲副本没有真实词元可供查表。若每一步都需要跨副本交换哈希，就可能等不到对端。昇腾因此会在 `cpu_offload=true` 时检查数据并行度（DP）和预填充上下文并行度（PCP）。任一大于 `1`，就会启用 `dp_shared_memory`，即使传入了 `false`。关闭主机卸载时不会自动开启共享。

重载时，`HOST_OFFLOAD_STORAGE_ATTR` 保留主机存储引用，使更新写回原表，避免每张卡重新分配整表。机内还可用 `local_shared_vmm` 映射共享的 INT8 表；该路径与外部共享表互斥。VMM 分配失败可退回主机注册路径，这与共享段本身创建失败是两种情况。

顺带一提查表时延隐藏开关 **`multistream_engram_overlap`**（多流重叠）：打开后，昇腾会把 Engram 的哈希计算、查表与跨卡交换放到一条辅助计算流上提前推进，与主干算子重叠执行，完整图模式（FULL graph）消费端只需等待外部事件同步。在 `v0.34.0` 中该开关**仅在 A5 上默认开启**，Atlas A2/A3 默认关闭。950DT 的 Memcache 示例显式关闭 P 端重叠。不同硬件下该开关与其他多流/图模式配置的组合约束，可对照[昇腾附加配置体系](ascend-config-system.md)并在[推理工作台](#/tools)中核对。

### 3. 跨实例共享池（`v0.34.0+`：`shared_engram`）与 RFork 快载协同

机内共享把“每副本一份”压成了“每台机器一份”，但走到多机 P/D 分离集群（见 [DeepSeek 生产实践](deepseek-serving-case.md)），做个直观估算：3 台预填充（Prefill）加 1 台解码（Decode）共 4 台主机，每台各存一份约 `200 GiB` 的表，全集群仅表底存就吃掉约 `800 GiB` Host DRAM，会和外置 KV 缓存池剧烈争抢主机内存。

自 `v0.34.0`（及 `main`）起，昇腾新增了跨实例 **`shared_engram`** 机制：把唯一一份只读大表交给独立的常驻 **Owner（持有者）进程**保管，所有消费实例启动时只需核对模型检查点指纹一致即可挂载，本地整表底存归零。按硬件互联形态，跨实例访问分成两条技术路线：A3 超节点走 **MemFabric BM**（超节点共享内存池服务）直接映射跨机全局虚拟地址（**GVA**，启动前须先预热芯片内控制核 **AICPU** 元数据算子以防录图卡住）；A2 与 A5 则经点对点高速单边传输库 **HIXL** 走远程直接内存访问（**RDMA**，A2 走以太网 **RoCE** 网卡、A5 走灵衢 **UB/URMA** 总线）按行拉取：

| 对比维度 | A3 路线（`backend: "a3"`，MemFabric BM GVA） | A2 / A5 路线（`backend: "a2" \| "a5"`，HIXL RDMA） |
| --- | --- | --- |
| 表驻留与缓冲机制 | Owner 将 `INT8` 表载入 MemFabric BM 主机池；消费端一次映射为 NPU 指针表 | Owner 将 `INT8` 或 `FP8` 表留在普通内存，按连接读者分配有界钉页中转区（协商上限 `262,144` 行） |
| 运行期查表方式 | **跨机指针直读**：现有 NPU Triton 核直接按行读出并现场反量化入 HBM | **显式按行拉取**：NPU 算哈希 → CPU 发 TCP 请求 → **HIXL READ** 拉回紧凑行进 HBM → 反量化 |
| 多层打包优化 | 两层 Engram 复用同一进程级 BM 会话、各自持有独立 BM 对象 | Owner 宣告 `batch_lookup` 且两层总命中行 $\le \text{capacity}$ 时合并单次拉取；超限或单 rank 图缓冲退回逐层读 |
| 硬性部署约束 | MRV2 下要求 `cpu_offload`；需含修复（`cafd1251`）的 MemFabric 安装包（`.whl`）；禁用 `dummy` 与 `sleep_mode` | 需编译 `libengram_hixl.so`，远端读取要求共享卸载的 INT8 或 FP8 表；**强制 `--shutdown-timeout > 0`**（默认 0，消费者须显式设置正值）优雅退租；A5 配 `--local-comm-res` |

区别于上文 `4 × 200 ≈ 800 GiB` 的估算，官方 `shared_engram.md` 给出了 4 台 A3 超节点的真机实测（3 组 `DP4/TP4` 预填充 + 1 组 `DP8/TP2` 解码，共 64 个逻辑 NPU，CANN 9.2 + torch-npu 2.10；运行期调优见 [CANN Runtime 与任务下发调优](ascend-runtime-and-tuning.md)）：1 个 Owner 持有 2 层表共 4 个 BM 对象、64 个 Worker 挂载 128 个层视图，**全集群表底存实测从约 824 GiB 降至约 208 GiB**（仅统计表底存，不含其余系统与设备内存），1440/1440 请求零错误，各长度桶吞吐与原生机内卸载持平；但在 20–40K 超长输入桶中，两侧推理引擎首词元时延（**TTFT**，Time To First Token）P50 均未达到 7s 目标。

此外，在 `v0.34.0` 及 `main` 中若同时启用 [RFork 权重快载](rfork.md)，跨机显存传输只负责主干权重，绝不把数百 GiB 的主机 Engram 表塞进设备侧传输通道。`rfork/local_weights.py` 为此做了三段协同：① 加载前由 `load_local_weights` 从本地独立把表填进主机内存，并用弱引用记住就绪张量与地址；② 由 `get_local_tensor_ids` 把这些已就绪的主机表豁免出 RFork 网络传输登记；③ 若 RFork 失败触发回退，由 `release_local_weights` 仅对归属当前模型的表执行 `close_host_offload` 释放锁页，避免投机草稿模型误拆掉主模型共用的表存储。

## 主机内存卸载与跨实例共享边界核对

| 边界项 / 常见踩坑 | 触发条件与精确约束 | 失败表现与工程处置 |
| --- | --- | --- |
| **Host DRAM 与 `/dev/shm` 容量独立核算** | 开启卸载只是把数百 GiB 表从 HBM 搬到主机内存；容器内机内共享须同机共享命名空间（常配 `--ipc=host`）且 `/dev/shm` 够放整表与对齐开销 | 共享段创建/挂接失败直接抛 `Engram shared-memory initialization failed`（不静默复制），或 `aclrtHostRegisterV2` 失败；按[主机内存、大页与 IPC 稳态](host-memory-and-hugepages.md)把唯一表底存、HIXL 中转区、KV 池与进程内存分开核算（共享段不按 worker 重复乘算） |
| **NUMA 绑核与锁页映射保护** | 启用 `cpu_offload` 时，Worker 向 [CPU 绑核](cpu-binding.md) 传入 `migrate_memory=False`，避免整进程跨 NUMA 节点搬迁已锁页的 UVA 地址 | 勿在容器外部用 `migratepages` 强行迁移运行中 Worker 的锁页内存，以免破坏 NPU 设备地址映射 |
| **自动共享的前提** | 昇腾在开启主机卸载后检查 `DP` 与 `PCP`，任一大于 `1` 就启用共享 | 先查最终配置，再按实际分片数检查头数；显式关闭主机卸载时不能同时请求共享 |
| **哈希头数整除与节点拓扑红线** | 非共享 `EDP` 要求层内哈希头数被 `TP × EDP` 整除（如 24 头配 16 卡整除失败）；且单副本 `TP` 与共享组须留在同一物理节点 | 调整 `TP` 组合或开启 `dp_shared_memory`（使查表仅按本副本 `TP` 切头），并确认容器共享同一 IPC 视图 |
| **A3 `shared_engram` 互斥与组件版本** | `v0.34.0` A3 跨实例共享要求 `cpu_offload`，禁用 `dummy` 加载与 [Sleep Mode](sleep-mode.md)；须配含 `cafd1251` 修复的 MemFabric 安装包（`.whl`） | 旧版安装包退出时可能重复加载原生库中止；控制面 TCP 无鉴权加密，仅限可信内网使用 |
| **A2/A5 HIXL 退出超时与行数上限** | `v0.34.0+` HIXL 查表在解码图回放前执行（单 rank 直接图缓冲路径保持逐层读，不新增解码图禁令），强制 `--shutdown-timeout > 0`（默认 0）。另一个计时器 `VLLM_WORKER_SHUTDOWN_TIMEOUT_SECONDS` 控制 Worker 退出，共享后端在该变量未设时才设为 120 秒。单次连接协商缓冲上限 `262,144` 行；停服须先停流量与全部消费者再停 Owner | 未设超时直接拒启，无超时强杀消费者会让 Owner 滞留租约；运行期批次命中超 `capacity` 抛 `EngramCapacityError`，按 `max(65536, capacity, max_tokens × local_heads)` 预留 |
| **辅助流重叠实测边界** | `multistream_engram_overlap` 在 `v0.34.0` 仅 A5 默认开启、A2/A3 默认关闭 | 跨代开启前先对照[昇腾附加配置体系](ascend-config-system.md)与[推理工作台](#/tools)核对图模式约束，并在目标长度负载下实测收益 |

## 对照源码

### 怎么开

1. **单机 Host DRAM 卸载与机内共享（`v0.34.0`）**：确保同机副本可见同一 `/dev/shm` 共享内存视图（容器常用 `--ipc=host`）且容量充足，启动 `vllm serve` 时传入：

   ```bash
   --engram-config '{"cpu_offload":true,"dp_shared_memory":true}'
   ```

   上游 `EngramConfig` 默认 `cpu_offload=True`、`dp_shared_memory=None`。未指定共享时，上游检查主机卸载、`DP > 1`、未启用 `use_thp` 及弹性 EP。昇腾另有 `PCP` 并行校验和自动共享逻辑。`disk_offload` 仅供 CUDA 上的 Qwen4Exp 使用，不能用它把本例的表转存到磁盘。`compile_factors()` 把影响嵌入执行与计算图结构的配置纳入哈希。
2. **跨实例共享池（`v0.34.0` 及 `main`）**：A3 先用 `python -m vllm_ascend.shared_engram --backend a3 --model /models/immutable-checkpoint --endpoint OWNER_ADDRESS:29500 --device 0` 启动 Owner 并等待日志打印 `POOL_READY`，各消费端保持 `--engram-config '{"cpu_offload":true,"dp_shared_memory":true}'` 并向 `--additional-config` 合并 `{"shared_engram":{"backend":"a3","endpoint":"OWNER_ADDRESS:29500"}}`；A2/A5 须先编译 `libengram_hixl.so`，启动 Owner（`--backend a2|a5` 加 `--fabric ub|roce`、配 `--engine-endpoint` 及互斥的 `--listen-port` 或 `--local-comm-res`），消费端须显式设置正数退出超时（如 `--shutdown-timeout 30`，默认 0 会直接拒启）并遵循先停消费者再停 Owner 的停服顺序。

### 会报什么错

| 触发条件 | 源码检查与报错信息 | 排查入口 |
| --- | --- | --- |
| 传 `dp_shared_memory=True` 但 `cpu_offload=False` | `ValueError: dp_shared_memory requires cpu_offload=True` | 核对 `--engram-config` 与版本分支 |
| 单副本、缺节点内共享组或同开弹性 EP | `dp_shared_memory requires data_parallel_size > 1 or prefill_context_parallel_size > 1.` / `dp_shared_memory needs a node-local sharing group with more than one rank` / `...not supported with elastic EP.` | 核对 `DP / PCP`、共享组与 `enable_elastic_ep` |
| 头数无法被 `TP × EDP` 均分 | `ValueError: Engram requires uniform head shards: ... cannot be divided over ... TP x EDP shards...` | 调整 `TP` 或启用 `dp_shared_memory` |
| TP 或 EDP 跨节点 | `Ascend Engram requires the TP ranks of one replica to stay on a single node` / `...all DP replicas to share the same node and shared-memory namespace` | 核对节点拓扑与共享内存视图 |
| A3 `shared_engram` 缺 `cpu_offload`、传 A2/A5 字段或同开 `sleep_mode` / `dummy` | `shared_engram requires Engram cpu_offload` / `A3 does not accept A2/A5 shared Engram options` / `Shared host Engram does not support dummy loading or sleep mode` | 核对`cpu_offload` 与附加字段 |
| A2/A5 未设退出超时，或配置 / 派生 / 运行期行数超限 | `shared_engram requires --shutdown-timeout > 0...` / `shared Engram capacity must be in [1, 262144]` / `shared Engram lookup needs ... rows, exceeding the supported limit 262144` / `EngramCapacityError: Engram batch exceeds configured remote capacity` | 加大 `--shutdown-timeout`，核对 `max_tokens × local_heads` 与 `capacity` |
| CANN 主机内存钉页或共享段初始化失败 | `RuntimeError: Engram shared backing creation failed` / `RuntimeError: Engram shared-memory initialization failed` / `RuntimeError: aclrtHostRegisterV2 failed: rc=...` | 核对 `--ipc=host`、`/dev/shm` 上限、容器 IPC 命名空间与 `ulimit -l` |

### 源码位置

- **论文动机与 `v0.34.0` 配置基线**：Engram 条件记忆结构动机见论文 [S1]；上游 `EngramConfig` 字段默认与校验见 `vllm/config/engram.py` [C2]；昇腾的 `PCP` 与弹性 EP 校验见 `patch_engram_config.py` [C3]；`edp` 并行组（Gloo 与设备后端切换）见 `parallel_state.py` [C4]。
- **单步查表、分片、Host UVA 与门控（`v0.34.0`）**：N-gram 哈希状态、SWA 槽位与死标记截断见 `hash_state.py` [C5]；`EDP` 哈希汇集与 `AllToAll` 换行见 `parallel.py` [C6]；分片嵌入表、Host 卸载与前向 `TP All-Gather` 见 `embedding.py` [C7][C8]；`HostUvaBuffer` 分配与 `aclrtHostRegisterV2` / `CHUNK_ROWS` 指针表见 `npu.py` [C9]；`AscendEngram` 键值投影与门控融合见 `layer.py` [C10]，Triton 算子与 A3/A5 边界见 `engram.md` [S11]。
- **机内共享与跨实例共享**：A5 默认重叠、NUMA 迁页保护、自动共享条件分别见来源 12–14。主机存储引用、VMM 和分片检查见来源 15–16，A3 实测、A2/A5 行数与退出顺序见来源 17–18，RFork 本地加载与卸载见来源 19。硬件能力和算子装载、950DT 的显式配置见来源 20–22。共享段初始化、行数上限与旋转门控见来源 23–25。
- **推导与未实测边界**：正文 $H = 4, d = 256, 10^8$ 行（$26.82\text{ GiB}$）对比 $T = 8$ 命中 $32$ 行（$9{,}216\text{ B}$ / `16 KiB` `BF16`）以及 $D = 4$ 相对 4 份独立全表的理论对比 $4E \to 1E$ 为教学示意设定与静态算术推导 [A][D]。
