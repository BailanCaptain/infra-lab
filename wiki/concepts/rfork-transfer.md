---
id: rfork-transfer
title: RFork 传输：登记空位、核对清单、分批读字节
type: feature
summary: >-
  新实例先向传输引擎登记本地显存空位，再向协调器申请借用源实例。拿到租约后，还要核对两端张量清单，才能按批读取权重。
aliases:
  - RFork manifest
  - RFork shape mismatch
  - RFork dtype mismatch
  - RFork weight transfer completed
  - Failed to transfer weights chunk
  - get_rfork_transfer_engine_info
  - RFork 元数据校验
  - RFork 内存注册
  - RFork storage owner
  - RFork shared draft
  - batch_register_memory_ex
  - RFork registration rollback
  - RFork tensor range
  - RFork 五道门
  - RFork 切段装批
  - RFork 同步读
  - RFork HIXL
chapters: []
order: 70
sources:
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L1-L260'
  - 'https://github.com/vllm-project/vllm-ascend/pull/12995'
  - 'https://github.com/vllm-project/vllm-ascend/pull/15439'
  - 'https://github.com/vllm-project/vllm-ascend/pull/16734'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L115-L276'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L446-L478'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/seed_client.py#L58-L110'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/seed_server.py#L178-L198'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/manifest.py#L17-L214'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L38-L190'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L227-L694'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L695-L876'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/tensor_layout.py#L223-L258'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/weight_state.py#L88-L118'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L712-L957'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/types.py#L68-L81'
verified:
  - main
evidence: C
relations:
  - to: rfork
    kind: builds-on
    note: 先看清总览里的三条通道分工，再拆解显存登记、五门清单核对与分批同步直读
  - to: rfork-layout
    kind: builds-on
    note: 必须先确定最终可传张量与布局形态，才能登记它们此刻对应的显存范围
  - to: rfork-identity
    kind: builds-on
    note: 配对键只负责挑出同构源实例，选中以后仍必须逐张量核验清单元数据
  - to: device-memory
    kind: builds-on
    note: 批量登记依赖 NPU 显存分配块快照与双保活列表，防止旧底层存储被分配器回收复用
  - to: cann-hccl
    kind: builds-on
    note: 传输引擎通过点对点数据面（HIXL/RDMA）按地址跨卡拉取权重，独立于推理期 HCCL 集合通信组但共用底层物理链路
contradicts: []
legacyAnchors:
  已经找到同构源实例为什么不能直接一把把显存拷过来: 两边切分相同为什么还不能直接按地址拷贝
  放到-glm-双机每张卡传两次字节和批数分开记: 主模型和草稿模型共享地址时谁登记谁来传
  独立会话怎样分批内存登记怎样延长张量寿命: 主模型和草稿模型共享地址时谁登记谁来传
  要搬多少字节只看清单不看请求: 第四步大张量切成不超过-1-gib-的段再按批读
  清单上每一项写着五个量元素个数和字节数要分清: 第二步用-http-向-a-要清单
  形状可以换个看法元素个数和类型不能变: 第三步第一个字节写进来之前整份清单要过五道门
  常见误解: 传输失败后哪些资源还能释放
  生产边界与防坑速查表: 传输失败后哪些资源还能释放
updated: '2026-12-03'
---

## 两边切分相同，为什么还不能直接按地址拷贝？

源实例 A（Seed）的各张昇腾 NPU 已经存有本卡的权重分片。新实例 B 也按相同方式切分了模型，在本地显存中分配好空张量。即使两边卡号相同，张量的地址、存储布局和可读期限也要分别确认。

1. **同一块权重在 A 和 B 里的起始地址根本不一样。** A 和 B 是两个独立进程，各自向显存分配器申请内存，B 不可能靠猜知道 A 显存里哪一段是哪一层权重，必须先找 A 要一份逐张量的「地址目录」，也就是**清单（Manifest）**。
2. **传输引擎只认自己登记过的地址。** 提供点对点高速直读的元戎传输引擎（`yr.datasystem`，底层按物理拓扑自动走机内昇腾高速互联 HIXL 或跨机无损以太网 RoCE / RDMA，独立于推理期的 [CANN 与 HCCL](cann-hccl.md) 集合通信组）拒绝读写未登记的裸地址；而且它只管记地址，不管这块显存中途会不会被 PyTorch 分配器收走复用。
3. **显存里躺着的只是一串没有标签的字节。** `float16` 和 `bfloat16` 都是每个元素占 `2` 字节，总字节数一模一样，但二进制编码完全不同；如果两边数据类型或昇腾 NPU 存储格式（如通用格式 ND 与分形格式 NZ）差了一丝，硬抄进来只会静默算出一堆乱码。所以**必须在写入第 1 个字节之前把整份清单全部核验通过**，绝不能边读边核、把模型弄成半新半旧。
4. **几百 GiB 不能一口吞，失败也不能留下烂摊子。** 底层同步直读按固定上限把大张量切段装批，既防止单次调用塞爆缓冲区，又把风险控制在可控批次内；万一中途网络断了，B 必须先把登记过的显存注销干净、停掉源服务，绝不能让半成品权重和新加载的模型同时把显存撑爆。

把这四道防线串起来，就是单张卡完整的传输闭环——记住它的真实先后顺序：**借租约之前先登记本地空位，借到源实例后再取清单、过五门、分批同步直读**。

## 第一步：先把 B 的空位登记给传输引擎

很多初学者容易把顺序记反：以为是先找协调器（Planner）借到源实例，再登记本地显存。实际上恰好相反——在向协调器伸手借租约之前，B 的每个 Worker 会先把本地搭好的空模型显存登记给传输引擎，并顺手算出结构摘要绑定进 `seed_key`（[身份匹配](rfork-identity.md)）。这样做有两个直接好处：第一，把几百上千个张量登记给引擎通常要花好几秒，提前做完就不白白消耗宝贵的租约有效期；第二，哪怕后面协调器回复「没有可用源实例」，这一步和原生传输引擎初始化也已经跑过了，日志里能清楚看到耗时。源实例 A 那一侧的登记，则早在它自己挂牌成为源实例时就已完成。

登记时交出去的不是孤零零一个权重地址，而是**权重自己那一段（逻辑范围）连同它所在的整块分配器显存（支撑范围）**一起交出去，同时用双保活列表锁住底层存储、为主/草稿共享划出排除区间：

```wiki-diagram
file: rfork-fig-storage-slice
```

拿一小段示意显存就能看懂这四个数的关系（`1000` 为教学示意地址，不是真实物理地址）：假设显存分配器批给进程一整块半开区间 `[1000, 2024)`（包含起点、不含终点，总长 `1024 B`）；权重 `W` 落在里面的 `1128` 处，有 `64` 个 `float16` 元素（每个 `2 B`，占 `128 B`）。登记时必须把四个数打包成四元组提交给带支撑块的批量登记接口：

| 登记要素（示意地址） | 计算方式 | 结果 |
| --- | --- | --- |
| 权重 `W` 的逻辑长度 | $64 \times 2\text{ B}$ | $128\text{ B}$ |
| 权重 `W` 的逻辑终点 | $1128 + 128$ | $1256$（半开区间 `[1128, 1256)`） |
| 所在整块显存（支撑范围）长度 | $2024 - 1000$ | $1024\text{ B}$ |
| 提交给引擎的四元组 | `(逻辑起点, 逻辑长度, 支撑起点, 支撑长度)` | `(1128, 128, 1000, 1024)` |

采用半开区间有个很贴心的工程好处：相邻两段可以在同一个端点无缝衔接，既不漏也不重复任何一个字节；引擎实际只会读写逻辑范围，绝不会把整块支撑显存都当成权重。完整登记流程按四步展开：

1. **找块并合并**：从 NPU [设备显存](device-memory.md)快照里拿出所有正在使用的分配块，挑出和待传权重有交集的块排序并合并重叠或相邻块（为避免逐个全表扫描，代码先给权重范围排序并记录前缀最远终点，再用二分查找快速配对）。
2. **扣掉主模型排除块**：如果当前加载的是投机解码草稿模型，先减掉主模型已经登记过的支撑块，防止同一片显存被登记或传输两遍。
3. **验证完整覆盖**：逐个核查每块权重的逻辑范围是否**完整落在**某一段支撑块里；只要有一块越界或被排除区间切掉一半，就直接失败，绝不把悬空范围硬塞给引擎。
4. **合并相邻段并分批提交**：同一支撑块里相交或紧挨着的逻辑范围先合为一项，中间有空洞则保留为多段；每批最多打包 `4096` 项，交给批量登记接口（`batch_register_memory_ex`）。

注意首次登记还会顺带完成两道前置检查：先初始化原生传输引擎，再扫描模型里所有非空且已物化的参数与缓冲区，确认它们全部躺在 NPU 上（已由本地加载完成的 Engram 宿主表例外）；一旦混入未豁免的 CPU 张量就直接拒绝。另外，只有待提交的逻辑登记列表非空时，才会要求传输引擎提供 `MemoryRegistration` 与 `batch_register_memory_ex`；至于现场的元戎运行时是否允许在同一个分配块里登记多段逻辑范围，仍须在真实 NPU 上实测核验。

## 登记了地址，权重就能活到传输结束吗

**光靠传输引擎的登记表，根本保不住显存不被回收。** 传输引擎手里只攥着一份「允许读写的地址白名单」，它并不知道、也拦不住 PyTorch 的 NPU 缓存分配器把没人引用的显存块收走、立刻分给别的新张量（分配器与流生命期见 [CANN Runtime 与任务下发调优](ascend-runtime-and-tuning.md)）。还要分清概念：这里保活的是 NPU 设备显存上的底层存储对象（`storage owner`），和操作系统对主机内存（DRAM）物理页做的 `mlock` 锁页完全是两码事（见[主机内存、大页与 IPC 稳态](host-memory-and-hugepages.md)）。

想象一个很隐蔽的事故：参数 `W` 的地址刚登记完，紧接着某个后处理函数把 `W` 的数据整个换成了另一块新张量。此时在 Python 代码里，`W` 这个变量依然活得好好的，只是它悄悄改指了新显存；而传输引擎白名单里登记的还是**旧地址**。如果没人再抓住那块旧存储，缓存分配器下一毫秒就会把它回收分给别的层，远端按旧地址抄走的就是一团毫不相干的脏数据。

为了彻底堵死这种悬空读，RFork 在登记那一刻会同时维护**两张保活列表**：一张存登记时收集到的张量对象，另一张单独锁住**登记瞬间**取出的原始底层存储（取不到有效存储持有者直接失败）。这两张列表一直攥在手里，直到确认注销登记或者整个传输引擎正常关停收尾，才肯放手。

这也直接解释了为什么不同布局的「重新登记」行为不一样：

- **走后处理前布局（checkpoint 布局，如未量化且不强制昇腾分形格式 NZ 的模型）**：字节读完后还要跑加载后处理，后处理可能给某些张量换上新存储；从磁盘回退加载也同理。这两种情况下，B 在自己当源实例之前必须按最终模型重新登记一遍，确保对外暴露的是真正最新的地址。
- **走处理后布局（如开启 W8A8 量化、权重 NZ 模式为 2 或硬件要求 NZ 的模型）**：B 在借权重之前就已经对空骨架跑完后处理（见[张量布局](rfork-layout.md#先看-b-要不要转布局)），登记的就是最终推理态显存，B 当源实例时直接沿用这份登记，不再重登。

## 第二步：用 HTTP 向 A 要清单

空位登记完、带着 `seed_key` 从协调器借到源实例 A 和租约之后，B 会沿控制通道向 A 的本地元数据服务发一次 HTTP `GET` 请求（`/get_rfork_transfer_engine_info?seed_key=...`，禁止自动重定向）。记住总览里的黄金边界（[三条通道](rfork.md#三条通道协调清单字节各走各的)）：**这次 HTTP 请求一个权重字节都不传**，只取回四个核心元数据项：

| 清单返回项 | 作用与强校验规则 |
| --- | --- |
| 协议版本 `rfork_protocol_version` | 必须是整数 `1`，防止不同代际协议混池互借 |
| A 侧传输引擎会话标识 | 发送端按 `host:rpc_port` 拼出，接收端校验为非空字符串，这是后面真正拉字节要连的数据面端点 |
| 权重五元组字典 | 每块权重映射为严格五元组 `(起始地址, 元素总数, 单元素字节数, 形状, 数据类型)`，前三个定范围，后两个定解释方式 |
| NPU 存储格式字典 | 每块权重映射为一个整数，记录 A 显存里这块张量的真实昇腾存储格式（ND / NZ 等） |

当前社区上游主线（`main`）在一次响应里就把上述四项全部给齐，不再保留早期旧版单独请求形状接口的兼容分支。其中每块权重到底要搬多少字节，只看**元素总数 × 单元素字节数**，和将来用户请求有多长、推理期 [KV Cache](kv-cache.md) 占多少显存毫无关系——例如一张示意清单里只有两块权重：`W1` 是 $1024 \times 1024$ 的 `float16`（$1{,}048{,}576 \times 2\text{ B} = 2{,}097{,}152\text{ B}$），`W2` 是长度 $1024$ 的 `float32`（$1{,}024 \times 4\text{ B} = 4{,}096\text{ B}$），合计就是：

$$2{,}097{,}152 + 4{,}096 = 2{,}101{,}248\text{ B} \approx 2.004\text{ MiB}$$

如果传过去的 `seed_key` 和 A 自己登记的不匹配，A 的元数据接口会直接回 **HTTP 404**（而健康检查接口 `/health_check_with_key` 在键不符时回 **HTTP 400**）。协议版本不对、返回体结构畸形或条目不是严格五元组，都会在读第一个字节之前被直接拦下——所以「端口通、curl 有返回」绝不代表元数据这一步已经过关。

## 第三步：第一个字节写进来之前，整份清单要过五道门

拿到清单后，B 绝不会边核对边开读。下面这张图把「写入第 1 个字节前必过的五道门」以及「大张量拆段 + 双上限装批」画在了一起，上下照着看最直观：

```wiki-diagram
file: rfork-transfer
```

顺着上栏从左到右，整份清单必须一关不落地通过五道门：

1. **名字集合与共享跳过核验**：本地与远端的张量名都必须非空，本地不能重名（注意远端 JSON 经解析器转成字典后，若原始报文里曾出现重复键已被覆盖，客户端无法事后检出）。扣除经校验落在主模型排除块内的共享跳过项后，两边剩余名字集合必须逐一相等，且跳过项必须真实存在于远端清单并已从本地剔除。
2. **协议与严格五元组、格式表校验**：NPU 存储格式表的名字集合必须与**完整远端权重清单**（含跳过项）一致且值全为整数；对所有未跳过项逐条解析五元组，要求地址、元素总数、单元素字节数为正整数（排除布尔值），形状各维非负且乘积恰好等于元素总数。
3. **逐张量元素数、数据类型与 NPU 格式核对**：对每个未跳过张量，逐一核对元素总数（`numel`）、单元素字节数（`element_size`）、数据类型（`dtype`）以及 `torch_npu.get_npu_format` 返回的昇腾存储格式完全一致。
4. **总量复验、按需换视图与稠密布局检查**：未跳过项的总条数与总字节数必须两端完全相等。如果某块权重两端形状写法不同（例如本地是一维 `6` 个元素、远端是 `2×3`），只要**元素总数相同**且能无拷贝切换视图（`view`），B 就会把本地张量换成远端视角（地址不变、不影响登记，也不做插值或转置；换不了则直接终止）；注意 `float16` 与 `bfloat16` 虽都是每元素 `2` 字节，但数据类型不同仍会被第 3 门挡下。发起读取前还会再扫一遍所有待读本地张量，确保全部满足无空洞、无重叠的稠密存储（`is_non_overlapping_dense_tensor`）。
5. **整份过关才发第 1 批读**：五门全绿，才生成最终的读地址清单；只要任何一项挂掉，实际写入 B 显存的字节数严格为 `0`。

再次强调：**这五道门核的是结构、类型与昇腾存储格式，不是逐字节内容校验和。** 传输只按 `numel × element_size` 读取连续稠密字节段，不搬运分配器对齐余量；如果运维在同一路径悄悄替换了同形状的新权重文件，仍需靠版本或部署策略名隔离（见总览[生产边界与防坑速查表](rfork.md#生产边界与防坑速查表)）。

## 第四步：大张量切成不超过 1 GiB 的段，再按批读

五道门全过，终于进入真正搬字节的数据面阶段。为什么不把几十 GiB 权重一次性塞进一次远程直读调用？因为底层传输引擎需要把单次同步请求的显存窗口与描述符数量控制在安全边界内，避免瞬时撑爆底层传输队列。代码中写死了两道不可通过 CLI 修改的硬上限：**每段、每批累计不超过 $1\text{ GiB}$，且每批最多装 $512$ 段。**

具体装批分两步走，对照上图下栏就能秒懂：

- **大张量先拆段，地址同步前移**：单个张量超过 $1\text{ GiB}$ 时，按 $1\text{ GiB} = 1024^3\text{ B} = 1{,}073{,}741{,}824\text{ B}$ 切成连续片段，源地址和目标地址随已切字节同步往后挪。拿一块 $2.5\text{ GiB}$ 的示意大权重（A 侧起点 $a$、B 侧起点 $b$）拆段：

| 切段（示意） | A 侧源起点 | B 侧目标起点 | 段长度 |
| --- | --- | --- | --- |
| 第 1 段 | $a$ | $b$ | $1\text{ GiB} = 1{,}073{,}741{,}824\text{ B}$ |
| 第 2 段 | $a + 1{,}073{,}741{,}824$ | $b + 1{,}073{,}741{,}824$ | $1\text{ GiB} = 1{,}073{,}741{,}824\text{ B}$ |
| 第 3 段 | $a + 2{,}147{,}483{,}648$ | $b + 2{,}147{,}483{,}648$ | $0.5\text{ GiB}$ |

- **顺序装批，撞任一上限即封批**：按清单顺序往当前批里装，只要下一段塞进来会超 $1\text{ GiB}$ 或满 $512$ 段，立刻封批发读再起下一批。比如三块示意权重 `W1 (0.6 GiB)`、`W2 (0.3 GiB)`、`W3 (0.8 GiB)`，`W1 + W2 = 0.9 GiB` 装第 1 批，再放 `W3` 变 `1.7 GiB` 超限，所以 `W3` 单独进第 2 批；再比如 `600` 个 `1 MiB` 的小张量合计仅 `600 MiB`（远小于 $1\text{ GiB}$），也会因为撞上 $512$ 段上限而拆成 `512` 段和 `88` 段两批。装批批数受张量大小与顺序影响，更多多张量顺序演练见总览[装批演算](rfork.md#借一次权重b-的每个-worker-走哪几步)。

读取由接收方 B 主动发起：每批执行一次**同步直读**，传入本批所有目标地址、源地址和长度列表。读完后，A 显存里的权重纹丝不动——这是「跨卡抄一份」，不是「搬走」，A 照常服务推理并继续当源实例。任何一批报错时，日志会精确记下是第几批、该批首末两块权重叫什么、底层返回码是什么，随后立刻转入撤销与回退流程。

有一个刻意保留的设计取舍值得知道：如果模型里两个不同名字的参数指向同一段底层显存（权重别名），实现上仍按名字逐条读取，因为接收方无法证明这两个名字在远端也保持相同的地址偏移关系。因此别名重叠的字节可能被读两遍，完成日志里统计的字节数也可能略大于去重后的真实显存占用。

## 任何一步失败：先撤销，再回退

从进入显存登记那一刻起，会话就被标成「必须清理（`CLEANUP_REQUIRED`）」。如果在登记、取清单、核清单或第 $k$ 批读取等可恢复阶段出错（注意：缺少必填项等配置错 `RForkConfigurationError` 会直接中止启动，不走回退），加载器绝不会直接把半新半旧的模型交上去，也不会贸然直接读盘，而是严格执行四步善后（完整分支见[启动路径](rfork-startup.md)）：

1. **会话清理（最多试 2 轮）**：依次停掉本地源服务、把归还租约交给后台线程（不要求此刻网络已确认收回），确认本地源服务停妥后注销已登记的显存（若本地源服务仍被会话持有，代码会直接拒绝注销，防止对外公布已失效的地址）。
2. **恢复进程级全局状态并释放本轮宿主表**：按构造空模型前拍下的快照，撤销半成品留下的编译钩子或全局状态。
3. **过回退安全双门**：必须同时满足 `service_stopped && memory_reset`（源服务已停且显存已注销）才放行默认加载；只要有一项没撤干净，宁可直接抛 `RFork fallback aborted` 中止启动，也绝不冒险往卡里再塞第二份模型引发显存溢出。
4. **回退读盘并按条件发布新源**：通过双门后走默认加载；仅当会话存在、前置模型状态准备原本成功且清理合格时，才按最终模型重新登记显存并尝试发布为新源实例。

底层显存注销藏着三条专门防「假干净」的细节：

- **先记录待清理地址，再提交登记**：批量登记中途报错时，引擎未必会说明前面哪些项其实已经登上了。因此代码在**每批提交之前**就把整批地址先记进待清理列表并继续保活存储；失败后立即尝试回滚注销，若回滚也没做完，就保留所有状态不明的地址和持有者待后续重清，绝不当成「什么都没发生」。
- **批量注销遇到「找不到」，改逐个核实**：接口允许批量注销一遇到首个不存在的地址就提前返回，后面的地址根本没清。因此批量注销收到 `kNotFound` 时，代码会逐个地址单条重试，只有单条确认 `kNotFound` 才算真正不存在。
- **注销登记与关停引擎分层处理**：注销只解绑这批权重，同一引擎实例还能留给回退路径复用；只有真正关停引擎（`finalize_transfer_engine`）才彻底收尾，且仅在引擎返回「还没准备好（`kNotReady`）」时重试（默认**最多调 10 次，含 9 个 1 秒间隔**），遇其他错误立即报失败。

## 「传完了」只说明这些读都成功返回了

看到日志打出 `RFork weight transfer completed`（含权重数、批数、GiB、耗时与吞吐，仅 `tp_rank == 0` 打 `INFO`，其余卡打 `DEBUG`），千万别把它当成端到端启动耗时：它**只统计第 4 步分批同步直读的循环本身**，不含搭空模型、布局后处理、显存登记和拉 HTTP 清单的时间（登记、拉清单、直读三段耗时另见 `DEBUG` 级 `RFork transfer stages` 日志）。而且如前所述，它没有逐字节内容校验和，上线验收必须在同配置、同采样参数下对照默认加载验证输出一致性（更多「假成功」边界见总览[「成功」至少有四种](rfork.md#成功至少有四种不能压成一个开关)）。

## 主模型和草稿模型共享地址时，谁登记、谁来传

开启[投机解码](speculative-decoding.md)时，同一张卡上往往既有主模型（Target），又有负责先猜几个 token 的草稿模型（Draft）。两者各有一套独立会话、独立配对键和独立批次——**主模型与草稿的清单永远不会混装进同一批，估算最少批数必须两套会话分开算再相加，绝不能把总字节合起来除以 $1\text{ GiB}$。**

如果草稿和主模型共享部分或全部权重（例如共享词嵌入或输出头），草稿加载时会先拿主模型已登记的支撑块当作**排除区间**，按共享程度分流（对照上方显存切片图下栏）：

| 草稿张量与主模型排除区间的关系 | 当前主线行为 | 排障与显存占用 |
| --- | --- | --- |
| **全部可传张量均完全落在主模型块内** | 走**全量共享快路径**：直接切 `eval()` 返回（`source=shared_target`），不登记显存、不借租约、不拉远端清单、也不重跑后处理（防止原地改坏主模型权重） | 仅按地址区间判定，不校对主模型数值；Engram 开启时须全卡一致 |
| **部分完全覆盖、其余完全独立** | 本地跳过完全覆盖项，只为草稿独有张量登记；拿远端清单后核验跳过项存在于远端并比对差集，只读独有部分 | 共享部分只在主模型会话读一遍，不会重复计入草稿传输字节 |
| **完全不重叠（含加载后才重绑的草稿自建张量）** | 草稿照常登记、借租约并传输全部独有权重；如果草稿先自建独立张量、加载完才改指主模型，原自建存储会被双保活列表一直钉在卡上直到注销 | 传输期读的字节与常驻权重可能不同，历史双机 16 卡 GLM-5.3-Flash 的 32 张租约、22 批下界与旧词表保活推演见 [GLM-5.3-Flash 分册六](glm-5-3-flash-ascend-runtime.md#双机-16-卡-rfork-同构扩容推演与两本账) |
| **单个张量跨过排除区间边界（部分重叠）** | 不算共享跳过项；扣除主模型块后找不到完整支撑覆盖，登记直接失败并走安全回退 | 绝不能凭地址相邻就假设能安全跳过或传输 |

## 传输失败后哪些资源还能释放

排查跨卡传输失败、显存残留或吞吐与预期不符时，先核对以下边界，并可联动[RFork 排障](rfork-troubleshooting.md)和[推理工作台](#/tools)做全链路排查：

| 常见误解或踩坑点 | 底层真实机制与风险 | 推荐处理动作 |
| --- | --- | --- |
| 「HTTP 200 返回了，说明权重传完了」 | HTTP 只拿地址与格式清单，一个权重字节都不传；真正搬字节靠元戎传输引擎走数据面端点 | 核对元数据接口后再查 `RFork weight transfer completed` 与两端传输引擎端点 |
| 「元素数、类型或 NPU 格式报错，肯定是网络丢包」 | 五道清单门全在写入第 1 个字节前执行，挂了说明两端模型配置、布局后处理或版本不一致 | 先比对两端清单、`dtype`、量化与 `weight_nz_mode`，别一上来查网卡 |
| 「传输日志吞吐很高，所以启动一定很快」 | `weight transfer completed` 只计同步直读循环，不含搭空模型、布局后处理、预登记与拉清单 | 打开 `DEBUG` 看 `RFork transfer stages` 三段耗时，并与默认加载端到端耗时对照 |
| 「调一次清缓存就能把残留显存全放掉」 | 只要双保活列表、全局登记表或未注销引擎仍拿着底层存储，缓存分配器绝不会回收；强删保活列表会引发悬空读脏数据 | 先查显存注销、`registration rollback is incomplete` 与进程级全局状态恢复 |
| 「同一分配块里只能登记一个张量」 | 客户端明确支持在同一支撑块里合并相邻段并保留空洞多段；每批最多 `4096` 项 | 现场元戎运行时对同块多段的兼容性须在真实 NPU 上实测确认 |
| 「主模型加草稿字节会把共享权重算两遍」 | 完全落在主模型排除块内的草稿张量会被跳过（全量共享走 `shared_target` 直接返回），只在主模型会话读一遍 | 区分「真共享」与「加载后才重绑的自建词表」，后者在传输期会作为独立张量读一次 |

## 对照源码

### 怎么开

选用 `--load-format rfork` 后，第一步本地显存登记（`register_destination`）与原生引擎初始化在向协调器借源之前执行，未命中热源时同样会跑过；后三步（取清单、过五门、分批同步直读）在拿到租约后执行。完整配置项与四类端口详见[配置与部署](rfork-config.md)；分批上限 `MAX_TRANSFER_CHUNK_BYTES = 1024**3`（`1 GiB`）、`MAX_TRANSFER_CHUNK_SEGMENTS = 512` 与内存登记批次上限 `MAX_MEMORY_REGISTRATION_BATCH_ITEMS = 4096` 均为源码硬编码常量，不可由 CLI 修改。

### 会报什么错

- **登记前检查与引擎接口**：`register_memory_region` 先初始化原生引擎（缺 `get_rpc_port` 报错），再调 `find_non_npu_state_tensors` 扫描非空已物化参数/`buffer`（豁免本地已加载 Engram 宿主表），违规报 `RFork does not support mixed-device model state; ...`；仅当待提交 `logical_registrations` 非空时要求 `MemoryRegistration` 与 `batch_register_memory_ex`，提交前缺接口则清空状态，提交中途报错则保留未决地址进入回滚。
- **取清单（`fetch_seed_transfer_info`）**：接收端发 `GET /get_rfork_transfer_engine_info?seed_key=...`（`allow_redirects=False`）。源服务端仅暴露该接口（错 `seed_key` 回 **HTTP 404**）与 `/health_check_with_key`（错键回 **HTTP 400**）。常见错误日志：`RFork seed metadata request returned status=...`、`RFork seed protocol mismatch: expected=1 got=...`、`RFork seed returned malformed transfer metadata...`、`RFork seed returned an invalid session or weight manifest.`、`RFork seed returned malformed format metadata.`。
- **五门清单核对与视图调整**：依次报 `Invalid weight info for ...`、`remote format manifest is missing, malformed, or differs`、`Weight info/dtype/storage format mismatch`、`manifest count/bytes differ`、`manifest names differ after validated shared skips`。`numel` 不等报 `Weight shape mismatch`，无法无拷贝 `view` 报 `Failed to reshape RFork tensor`，调整成功在 `tp_rank == 0` 打 `INFO` 汇总 `RFork reshaped %d tensor(s) to the seed layout`（其余 `DEBUG`），发读前复验 `is_non_overlapping_dense_tensor`。
- **分批直读与回退清理**：每批调 `batch_transfer_sync_read(session_id, client_ptrs, seed_ptrs, lengths)`（本地目标地址在前），失败报 `Failed to transfer weights chunk %d/%d, first: %s, last: %s, ret=%s`；找不到完整支撑块报 `is not fully covered by a registration block`，回滚未完成打 `registration rollback is incomplete`，持有源服务期间拒绝注销报 `refuses to unregister memory while the seed server is owned`。批量注销遇 `kNotFound` 转逐地址核实；`finalize_transfer_engine` 仅在 `kNotReady` 时重试（最多 `10` 次调用、含 `9` 个 `1` 秒间隔）。可恢复异常打 `RFork transfer failed: ..., clean up and fall back to default loader`，至多 `2` 轮 `prepare_for_fallback`，双门 `can_schedule_seed`（`service_stopped and memory_reset`）未过则抛 `RFork fallback aborted ...` 中止启动。

### 源码位置

下表行号锚定于社区上游 `vllm-ascend@9228f19e`（`main` 逐行核验归档快照）的 `vllm_ascend/model_loader/`；当前 `main` 基线为 `vllm-ascend@d9945916`（额外包含 `rfork_loader.py#L604-L619` 的 MLA `W_UV`/`W_UK_T` 稠密化处理）：

| 入口 | 对应职责 |
| --- | --- |
| `rfork/session.py#L115-L276`、`#L446-L478` | 先登记后借租约、传输三段耗时日志、拒绝带源服务注销与清理顺序 |
| `rfork/seed_client.py#L58-L110`、`rfork/seed_server.py#L178-L198` | `fetch_seed_transfer_info` 协议版本 `1` 校验；源端错键回 `404` / `400` |
| `rfork/manifest.py#L17-L214` | 严格五元组解析与 `validate_weight_manifest` 五门校验 |
| `rfork/transfer_backend.py#L38-L190`、`#L227-L694` | `1 GiB` / `512` 段拆段装批、双保活列表、Ex 批量登记、回滚、`kNotFound` 逐地址注销与 `finalize` |
| `rfork/transfer_backend.py#L695-L876` | 差集与共享跳过、视图调整汇总、稠密复验、`batch_transfer_sync_read` 与完成日志 |
| `rfork/tensor_layout.py#L223-L258`、`weight_state.py#L88-L118` | `reshape_tensor_to_seed_shape`、混合设备扫描与共享 `is_non_overlapping_dense_tensor` |
| `rfork/rfork_loader.py#L712-L957`、`rfork/types.py#L68-L81` | `shared_target` 全量共享快路径、双门安全回退（`can_schedule_seed`）与条件发布 |

**来源与结论对应：**

- 上游 RFork 官方指南（传输流程、共享草稿快路径与部署前提）及演进合入 PR `#12995`、`#15439`、`#16734` [S1][S2][S3][S4]。
- 会话编排、先登记后借租约、三段耗时日志与拒绝带源服务注销 [C5][C6]。
- 元数据 HTTP 拉取协议版本 `1` 校验与源服务端错键 `404` / `400` 响应 [C7][C8]。
- 严格五元组解析与五门清单、逐张量 NPU 格式校验 [C9]。
- `1 GiB` / `512` 段拆段装批、双保活列表、Ex 批量登记（`4096` 项）、回滚、`kNotFound` 逐地址注销、`finalize` 重试及分批同步直读 [C10][C11][C12]。
- 形状无拷贝换视图、混合设备扫描与 `weight_state.py` 稠密布局复验 [C13][C14]。
- 全量共享快路径、双门安全回退（`service_stopped && memory_reset`）与条件发布 [C15][C16]。
- 文中三块权重装批、`2.5 GiB` 拆段地址递进、`2.004 MiB` 清单与 `[1000, 2024)` 支撑块示例为教学示意推导 [A][D]。

**待核：**

- 现场元戎传输运行时是否支持在同一分配器支撑块内接受多段带空洞的 `batch_register_memory_ex` 逻辑登记，须在目标集群实机核验。
- 同配置开启 RFork 后对比默认加载的真实端到端分段耗时与输出一致性，须在生产集群实测补齐。
