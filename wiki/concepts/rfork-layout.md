---
id: rfork-layout
title: RFork 张量布局：先对齐算子要的形状，再决定搬什么
type: feature
summary: >-
  跨卡按裸地址抄权重前，必须先弄清源卡高带宽显存里的权重此刻长什么样：开启量化或昇腾分形排布（FRACTAL_NZ）时，源卡早已完成转置、重排并派生新张量，新实例必须先对空骨架跑完后处理并等流同步再直读；否则先直读再补做适用后处理。本页用白话讲清两条布局路线、共享采集内核 weight_state.py 的两阶段广度优先扫描与三项运行期工作区排除规则。
aliases:
  - RFork 张量布局
  - RFork processed layout
  - RFork checkpoint layout
  - RFork NZ
  - RFork topk_indices_buffer
  - RFork conflicting tensor entries
  - collect_transferable_tensors
  - processed layout
  - checkpoint layout
  - RFork 排除名单
  - _RUNTIME_ONLY_TENSOR_NAMES
  - weight_state.py
chapters: []
order: 50
sources:
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L1-L260'
  - 'https://github.com/vllm-project/vllm-ascend/pull/16734'
  - 'https://github.com/vllm-project/vllm-ascend/pull/17366'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L729-L746'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L562-L639'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L805-L877'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/weight_state.py#L88-L115'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/weight_state.py#L308-L502'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/tensor_layout.py#L58-L258'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L490-L559'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/transfer_backend.py#L780-L828'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/local_weights.py#L61-L97'
  - 'vllm-ascend@9228f19e:vllm_ascend/ops/fused_moe/routed_experts.py#L102-L145'
  - 'vllm-ascend@9228f19e:vllm_ascend/ops/fused_moe/shared_experts.py#L143-L185'
  - 'vllm-ascend@9228f19e:tests/ut/model_loader/rfork/test_registration_cache_isolated.py#L63-L85'
  - 'vllm-ascend@d9945916:vllm_ascend/model_loader/rfork/rfork_loader.py#L604-L619'
verified:
  - main
evidence: C
relations:
  - to: rfork
    kind: builds-on
    note: 先从总览区分直读与回退两条路径，再深入量化与昇腾分形排布为何把后处理前移到传输之前
  - to: rfork-startup
    kind: builds-on
    note: 先转好布局再借权重把后处理挪到登记显存与申请租约之前，直接改变整条启动顺序
  - to: rfork-identity
    kind: builds-on
    note: 量化配置字典进入兼容性指纹，而决定布局路径的三项开关由预登记清单的结构摘要与五门核对兜底约束
  - to: tensor-layout
    kind: builds-on
    note: 理解昇腾常规排布（ND）与分形排布（FRACTAL_NZ）的分块与补齐差异，是判断后处理不可省的前提
  - to: quantization
    kind: builds-on
    note: W8A8 等权重量化在加载后会转置、转分形排布并派生 FP32 缩放副本，直接决定走先转后借路径
  - to: device-memory
    kind: builds-on
    note: 派生权重、不同视图与运行期临时工作区都驻留在 NPU 设备显存里，按底层存储与稠密步长判定可传边界
contradicts: []
legacyAnchors:
  放到-glm-双机w8a8-走哪条路哪些张量要留意: 布局路径派生权重与排除名单核对
  moe-那两道临时处理这套部署都用不上: 先看-b-要不要转布局
  为什么索引器工作区不随权重一起传: 本机的工作区不从-a-搬
  常见误解: 布局路径派生权重与排除名单核对
  生产边界与防坑速查表: 布局路径派生权重与排除名单核对
updated: '2026-12-03'
---

## B 从 A 读来的权重，为什么不能照磁盘形状直接用

站在白板前想一个最直观的比喻：共享硬盘里的权重文件（checkpoint），好比还封在纸箱里的零件；而正在服务的源实例 A，早已把零件拆箱、旋转摆好、按昇腾芯片的矩阵计算单元切成一格一格的托盘，还在旁边多写了几张纸箱里原本没有的换算小纸条。箱子早就被扔掉了——此刻躺在源实例 A 高带宽显存（HBM）里的，只有拆箱摆好之后的**推理态权重**。

[新实例 B](rfork.md) 用 RFork 启动时，并不是去翻硬盘纸箱，而是通过高速网络按显存起始地址，把 A 显存里的字节原封不动抄进 B 的空位里（条件记忆外挂表 Engram 等驻留主机的 CPU 卸载表仍走本地加载，未命中或失败回退时也照常读盘）。按裸地址逐字节对拷，有一个死前提：**A 和 B 两边的张量布局必须严丝合缝一模一样**——包括形状、每个数字占几个字节（数据类型）、底层硬件排布格式，以及加载后额外派生出来的新张量。

拿一个极小的教学示意例子推演一遍，立刻就能看懂错位有多致命。先记清三种常见精度：`int8`（8 位整数）每个数占 $1$ 字节，`BF16` / `FP16`（16 位浮点）占 $2$ 字节，`FP32`（32 位单精度浮点）占 $4$ 字节：

- 磁盘文件里有一块量化专家权重，形状是 `6 行 × 4 列` 的 `int8` 整数，一共 $24$ 个数、$24$ 字节，按行排布：第 2 行第 1 个数排在第 $5$ 个字节。
- 实例 A 从磁盘装完后，立刻跑了一遍**加载后处理（`process_weights_after_loading`）**：先把它转置并连续化成 `4 行 × 6 列`，再按昇腾硬件矩阵计算块重排、按需补齐成**昇腾分形排布（`FRACTAL_NZ`）**（见[张量布局](tensor-layout.md)；例如部分量化专家的分组矩阵乘与激活融合算子要求这种格式，并非所有昇腾算子都只认分形排布），顺手还把缩放系数另存了一份 $4$ 字节 `FP32` 副本——这份副本在原始磁盘文件里压根不存在。
- 后处理直接替换掉了原来的数据，A 的显存里只剩处理后的这一版。

现在假设新实例 B 不知道这些变化，傻傻地照磁盘形状开一个 `6 × 4` 的空位去按地址直读 A 的字节。哪怕先不叠加分形排布、只看转置后的 $24$ 字节：A 转置成 `4 × 6` 后，原来第 2 行第 1 个数已经挪到了第 $2$ 个字节；B 按 `6 × 4` 解释第 $2$ 个字节，会以为那是第 1 行第 2 个数，整张矩阵的数值全串了位！如果再叠加 `FRACTAL_NZ` 的分块重排与对齐补齐，连实际占用的物理字节数都不再是 $24$ 字节，而且 B 的显存里还压根缺那份 `FP32` 缩放副本的坑位。

所以，**RFork 搬的是源实例此刻真正在显存里用的推理态张量，而不是磁盘文件里的原始切片。** 只要量化打包、转置或分形排布改变了张量的形状、底层格式或派生出新张量，B 就必须先把自己的空位捏成和 A 一模一样的布局，绝不能拿磁盘形状硬接。

## 为什么不能先收下，再自己转

有人马上会问：既然都要做后处理，B 能不能先按磁盘形状把字节收进显存，再自己跑一遍后处理？

想一秒就会发现行不通：A 显存里本来就已经是**处理过的成品**，根本没有「未处理的原始权重」可借。B 如果硬把成品当原料收进来再跑一遍后处理，轻则把已经转置好的矩阵再转置一次倒腾回错的方向、或者对已经是分形排布的显存重复转换，重则因为连派生张量的空位都没建出来，压根接不住 A 清单里多出来的那些张量。

因此，遇到这类模型，RFork 走的是**「先转好布局再借权重」（代码称 `processed layout`）**：B 先在本地搭出空模型骨架，趁着里面还是随机空壳数据时就先跑完一遍同样的加载后处理，把每个张量的名字、形状、数据类型、昇腾硬件存储格式以及所有派生空位都造得和 A 分毫不差；接着再借高速网络，把 A 显存里真实的字节一对一覆盖进这些空位里。空壳跑后处理算出来的那些垃圾派生值，也会在直读阶段被 A 的真实派生值原样覆盖——前提是采集程序能把这些派生张量一个不落地全找出来，后文会专门拆解怎么找全。

把「先转好布局再借权重」和「先借权重再做后处理」两条路线并排摆在下面，配合共享采集内核的扫描范围与排除名单，整页的骨架一眼就能看清：

```wiki-diagram
file: rfork-layout
```

这条路线的代价也很直白：搭空模型和做布局后处理一步都省不掉，RFork 省下的只是读共享磁盘、解析文件和主机拷显存那一段（四项开销对照见[总览](rfork.md#为什么要借代价又在哪)）。

那会不会出现 A 走了「先转再搬」、B 却走了「先搬再转」的尴尬？并不会。虽然下一节决定走哪条路的三项开关（是否量化、权重分形排布开关、硬件强制分形策略）本身**不直接作为独立字段**写进[配置兼容性指纹](rfork-identity.md)（配置指纹只对模型自带的量化配置字典取独立摘要），但 B 在向协调器借源之前，会先在本地登记显存，并把清单里每个张量的标准编号、形状、数据类型和昇腾存储格式算成**结构摘要（`structural_digest`）**拼进最终配对键；拿到源清单后还会再过五道铁门逐项核对。只要开关差异真的改变了任何一个张量的形状、精度或分形格式，两边在结构摘要层就会自动分池，绝不会把不同布局的数据硬抄到一起。

## 先看 B 要不要转布局

到底走哪条路线，完全由 B 的启动配置决定，跟以后推理时每个请求有多少词元（token）毫无关系。以下三个条件只要**满足任意一条**，B 就走「先转好布局再借权重」（`processed layout`）：

1. **模型开启了量化**：即模型配置里的 `quantization` 字段非空（只要不是未设置 `None` 就成立，不把其他假值当成未设置）；
2. **权重分形排布开关配为 `2`**：即昇腾配置里的 `weight_nz_mode == 2`（代码先排除布尔值，再按整数判断）。为什么只认 `2`、不认默认值 `1`？因为在普通权重格式选择函数里，`0` 表示关闭可选分形转换，`1`（默认）只允许符合条件的量化权重转分形——而开了量化时第 1 条早就成立了；只有配成 `2` 时，连未量化的 `BF16` / `FP16` 浮点权重也会被换成昇腾分形排布，所以必须提前把空位转好。注意 `0` 并不等于全局禁用所有分形排布，硬件强制策略和部分融合专家算子内部仍可能直接触发转换；
3. **当前昇腾芯片策略强制权重使用分形排布**：即硬件权重布局策略命中 `FORCE_NZ`。

三条**全都不成立**时，B 才走另一条路——**「先借权重再做后处理」（代码称 `checkpoint layout`）**。这里有一个极易看名字误解的坑：`checkpoint layout` 只是接收端执行路径的代号，**绝不保证源实例 A 显存里的权重此刻还是磁盘里的原始形状**！例如未量化的混合专家（MoE）模型，就算没开量化、分形开关取默认 `1` 且硬件不强制分形，A 的后处理依然可能把专家权重转置过。排查现场时，别只猜路径名，直接翻开两端配置并查看启动日志里是否出现采用加载后布局传输的记录。

## 两条路，后处理放的位置不同

再强调一次边界：**两条路里的「读」，都是通过传输引擎从源实例 A 的 NPU 高带宽显存里直接按地址读字节**，跟读磁盘文件没有关系。它们真正的分歧，在于把后处理和显存登记放在「直读之前」还是「直读之后」：

| 路线 | 从源实例 A 直读之前 | 从源实例 A 直读之后 | B 自己挂牌当新源实例之前 |
| --- | --- | --- | --- |
| 先转好布局再借（`processed`） | 搭空骨架 → 空壳跑完加载后处理 → 等 NPU 流同步落盘 → 登记显存并绑定结构摘要 → 借租约 | 跳过一般后处理，仅按需刷新平坦化量化（FlatQuant）的宿主标量，切 `eval()` 推理模式 | **直接沿用**读前已登记的最终显存缓冲区，不再重登 |
| 先借权重再后处理（`checkpoint`） | 搭空骨架 → 登记显存并绑定结构摘要 → 借租约；核对清单时按需改视图形状 | 补跑适用后处理（但临时跳过未量化融合 MoE 重复转置），切 `eval()` 推理模式 | **一律重新刷新**显存登记，防止后处理换掉底层存储地址 |

这里有两个极关键的硬件与算子细节，不懂就很容易在线上踩坑：

- **为什么「先转好布局再借」在登记显存前必须调 `torch.npu.synchronize()`？** 昇腾 NPU 上的矩阵转置和 `FRACTAL_NZ` 分形格式转换是**异步**下发到设备流里排队的——Python 函数返回时，芯片可能还在后台慢慢搬字节。如果不调流同步等转换全部落盘就立刻登记显存、发起跨卡直读，远端高速网络写入和本卡异步转换就会同时踩在同一段显存地址上，直接把权重写花（异步流下发机制见 [CANN Runtime 与任务下发调优](ascend-runtime-and-tuning.md)）。
- **MoE（混合专家）模型上的两道精准临时钩子，不是一刀切关校验。** 很多同学看到源码里对 MoE 做了上下文拦截，以为 RFork 把 MoE 后处理全跳过了，其实两道钩子作用在不同路线、不同阶段，退出上下文时都会立刻还原：
  1. **读前临时摘掉共享专家一致性包装（仅 `processed` 路径且开启共享专家多流重叠）**：打开 `multistream_overlap_shared_expert`（默认关闭）时，带共享专家的 MoE 层会在后处理外包一层校验，比对拆两段算和合并算的输出是否一致。B 在借权重前面对的是随机空壳数据，跑一致性比对没有意义，所以临时还原成被包装的原始后处理函数；没开这个开关时压根没包装可摘。
  2. **读后临时跳过未量化融合 MoE 转置（仅 `checkpoint` 路径）**：拿一块无需补齐的未量化 MoE 专家示意张量 `(1, 6, 4)` 演一遍就明白——A 在加载后已经把它转置并连续化成了 `(1, 4, 6)`（仍是 $24$ 个元素）。B 刚搭好的空位还是 `(1, 6, 4)`；核对清单时，只要元素总数（`numel`）一致且能安全建立视图（`view`），B 就先把自己的视图改成 `(1, 4, 6)` 再原样接住 A 已转置的字节。既然字节已经转置好了，读完补跑后处理时就必须把「未量化融合 MoE」这一种方法的转置临时置成空操作，否则再转一次又倒回 `(1, 6, 4)` 了！同时稠密层照常跑后处理；而如果遇到补齐导致 `numel` 不同、无法 `view` 或涉及 ND/NZ 格式变化，改视图救不了场，会直接走失败回退。

## 要搬的张量，藏在模型对象的三个角落

如果只把 PyTorch 模型里常见的可训练参数表（`parameters`）拿去传输，昇腾上的大模型推理多半会直接算错。原因很简单：加载后处理建出来的派生权重，常常不放在参数表里，而是藏在模型对象的另外两个角落——不求导的普通张量登记表（`buffers`），或者直接挂在模块与算子实现对象的 Python 属性上。

后处理完成后，怎样找全推理要用的权重？`v0.34.0` 和 `main` 都把张量枚举放在三个昇腾加载器共用的 **`weight_state.py`** 中。RFork 通过 `rfork/tensor_layout.py` 调用其中的最短路径枚举函数。

- **NetLoader 与 BigTensorLoader 采用策略 A（访问链深度优先 DFS）**：按首次遇到顺序记录每块张量的访问路径链，方便落盘快照或点对点回放还原；
- **RFork 采用策略 B（两阶段规范最短路径广度优先 BFS）**：因为 RFork 要求源实例 A 和新实例 B 在各自独立的进程里，必须对同一批显存张量推导出**一字不差的标准编号**（用于生成结构摘要和五门清单核对），绝不能因为两台机器的 Python 属性插入顺序略有不同就起出两个名字！

这套两阶段广度优先扫描到底怎么找、怎么去重？先看不同布局路线分别翻哪几个角落：

| 扫描角落 | 先借权重再后处理（`checkpoint`） | 先转好布局再借（`processed`） |
| --- | --- | --- |
| 1. 正式注册的参数表（`parameters`）与缓冲区（`buffers`） | **优先扫** | **优先扫** |
| 2. 模块上名为 `impl` 的算子实现对象公开属性树 | 递归扫其中的张量、容器与自定义对象属性 | 同样递归扫 |
| 3. 模块其他普通公开属性里的张量与列表/元组/字典容器 | 不做这层扫描 | 扫张量与容器（普通属性下的自定义对象不递归展开） |

举一个最能体会「派生状态有多要紧」的真实例子：**多头潜在注意力（[MLA](mla.md)）**以及稀疏注意力实现，会把磁盘里原本的键值投影权重拆开、转置成两份真正参与计算的上投影派生权重 `W_UV` 和 `W_UK_T` 挂在 `impl` 算子对象下面，原本那块原始投影权重随后就被释放成元素个数为 `0` 的空张量（当前上游 `main@d9945916` 另在 `rfork_loader.py` 中增补了对 MLA `W_UV`/`W_UK_T` 的稠密化处理，避免非连续视图卡在稠密步长校验上）；而 8 位整数量化（W8A8）混合专家层新建的 `FP32` 缩放副本，则直接挂在模块的普通公开属性上。如果只数磁盘文件或参数表条数，这些决定输出精度的核心状态全会漏掉。RFork 不写死某个模型的张量名，而是靠「读前跑后处理造出派生空位 + 共享内核分层扫描」把它们一网打尽。

在把扫到的张量真正送进显存登记和传输清单之前，共享内核还要严守**四条显存边界红线**：

1. **同一块张量挂在多个名字下只留最短标准名；同名冲突直接报错。** 两阶段扫描先赋予正式注册的参数/`buffer` 最高优先权，再沿广度优先向外展开（跳过函数、方法、类本身与循环引用），并为每块张量计算精确签名 `(data_ptr, numel, shape, dtype, device, stride)`。完全同签名的多个挂载点只保留高优先权或字典序最短的那一个标准 ID；如果容器里两个不同键居然格式化出同一个标签名，直接抛错拒绝猜测。
2. **同一底层显存的不同视图各自保留，但严禁空洞或重叠步长。** 如果两个逻辑名字指向同一块显存（[设备显存](device-memory.md)）上的不同切片、不同起点偏移或不同步长，它们的签名不同，都会作为独立逻辑条目进清单（底层显存登记会合并区间，但远端直读按条目拉取，见[传输页](rfork-transfer.md)）。同时，共享内核会用稠密步长校验检查每个张量是否占用一段连续无空洞的字节区间——无空洞的稠密转置视图允许通过，带步长空洞或元素自重叠的视图会被直接拒绝，因为点对点按字节区间直读无法安全表达它们。
3. **占位张量、空张量与非 NPU 张量不进传输清单。** 元数据占位张量（`meta`）、元素数为 `0` 的空张量以及不在昇腾 NPU 上的张量都不会进入远端传输清单。
4. **单独抓出漏网的主机侧参数/缓冲区（本地已装宿主表除外）。** 登记前还会专门排查「已经物化却留在 CPU 主机内存里的参数与 `buffer`」，防止遗漏本应同步的主机侧权重状态；唯一的合法豁免是已经由 `local_weights.py` 在本机加载完成的 Engram 宿主侧 CPU 表。

## 本机的工作区不从 A 搬

除了真正存参数的权重和派生张量，模型对象上还会挂着另一类完全不同性质的 NPU 显存——**运行期临时工作区**。最典型的例子是稀疏注意力在推理时挑前 $k$ 个历史位置（top-k）用来暂存下标的缓冲区：它里面存的不是模型参数，而是一张随**本机配置的最大批处理上限**（`max_num_batched_tokens`）动态开出来的草稿纸（主机工作区与设备缓冲的划分边界另见[主机内存、大页与 IPC 稳态](host-memory-and-hugepages.md)）。

批处理上限并不会写进 RFork 的[配置兼容性指纹](rfork-identity.md)——这意味着集群完全允许把批上限设成 `2048` 的源实例 A，和批上限设成 `4096` 的新实例 B 配成一对！如果不把这块临时工作区挡在清单外面，拿仓库里的隔离单测核算一遍就知道会发生什么（每行 $2048$ 个下标，每个 `int32` 下标占 $4$ 字节）：

| 批处理上限（单元测试样例） | 临时下标工作区字节算式 | 单卡显存占用 |
| --- | --- | --- |
| `2048` | $2048 \times 2048 \times 4\text{ B}$ | $16\text{ MiB}$ |
| `4096` | $4096 \times 2048 \times 4\text{ B}$ | $32\text{ MiB}$ |

$$\text{两实例工作区差额} = 32\text{ MiB} - 16\text{ MiB} = 16\text{ MiB}$$

两边形状对不上，一旦把这块草稿纸扫进清单，结构摘要和五门核对立刻报错失败。

为此，共享内核 `weight_state.py` 维护了一张显式的**运行期排除名单（`_RUNTIME_ONLY_TENSOR_NAMES`）**，在遍历子属性边时按路径最后一段的属性名直接切断，目前共写死三项：

- `topk_indices_buffer`：稀疏注意力用于暂存 top-k 下标的运行期工作区；
- `_rope_derived_cos_cache` 与 `_rope_derived_sin_cache`：旋转位置编码（RoPE）在各机本地按需派生的余弦/正弦缓存。

这里有两条必须记牢的边界：第一，拦截只切断命中的那个属性名分支——如果同一块底层显存恰好同时挂在另一个合法权重属性名下，依然会被合法名字正常采集；第二，**这是一张写死名字的白名单式排除表**，不会自动嗅探新模型日后新增的其他运行期临时缓冲区，也绝不能为了图省事一刀切改成「排除所有 `buffer`」（否则会把大量真正的常量权重表一起扔掉）。

涉及历史双机 16 卡 `GLM-5.3-Flash`（TP8 / DP2 / EP16、W8A8）的走哪条布局路径、两道 MoE 临时钩子为何均不命中，以及主干 11 层与 MTP 草稿共 `132.09 / 136.0 MiB` 索引器工作区的完整推演，已归档至 [GLM-5.3-Flash 分册六：双机 16 卡 RFork 同构扩容推演](glm-5-3-flash-ascend-runtime.md#双机-16-卡-rfork-同构扩容推演与两本账)。

## 布局路径、派生权重与排除名单核对

排查跨实例布局错配、派生张量遗漏或临时工作区形状冲突时，先按下表核对，再用[推理工作台](#/tools)和 [RFork 排障](rfork-troubleshooting.md)交叉验证。若报错涉及 MLA 投影权重，请对照文末的 [`v0.34.0` 与 `main` 差异](#版本差异)。

| 常见现象或误解 | 底层真实机制与风险 | 推荐处理策略 |
| --- | --- | --- |
| 以为「张量形状相同，字节布局就一定相同」 | 量化打包、数据类型、昇腾 `FRACTAL_NZ` 分形排布与补齐都会改变字节解释方式和物理长度 | 两端核对结构摘要与 `RFork tensor layout summary` 日志，不要只比对 `shape` |
| 把「转好布局再搬」误解成「收到字节后再转」 | 正好相反：B 必须先对空骨架跑完加载后处理并等 `torch.npu.synchronize()` 落盘，再按地址直读 A 的成品字节 | 量化模型、配 `weight_nz_mode = 2` 或命中硬件 `FORCE_NZ` 时，预留空壳后处理时间 |
| 以为 `weight_nz_mode = 0` 会禁用所有昇腾分形排布 | `0/1/2` 只控制普通选择函数里的可选转换，硬件 `FORCE_NZ` 策略和部分融合专家算子内部仍可能触发转换 | 核查硬件策略与具体算子路径，以结构摘要和清单里的逐张量 NPU 格式为准 |
| 认为「MoE 两道临时钩子在所有 MoE 模型上都会触发」 | 读前摘共享专家包装仅在开启 `multistream_overlap_shared_expert` 且走 `processed` 路径时生效；读后跳未量化转置仅在 `checkpoint` 路径触发 | 调试时先报清当前布局路径、量化方式与共享专家多流重叠开关状态 |
| 把扫描里的 `impl` 当成量化方法本身 | `impl` 是模块挂着的算子实现对象（常见为注意力后端）；量化方法另行挂载，量化派生缩放张量多半挂在层对象的普通公开属性上 | 查派生张量缺失时，分别核对 `impl` 属性树与 `processed` 路径下的普通公开属性 |
| 以为「加了运行期排除名单就不会再有形状不匹配」 | `_RUNTIME_ONLY_TENSOR_NAMES` 只写死拦下 3 个名字；真正的权重布局差异仍会被五门校验拒绝，新模型自建的其他临时工作区也不会自动排除 | 遇到新模型按批上限变化的缓冲报错时，先确认是否属本机临时工作区，再逐项评估纳入名单 |
| 未加载的 CPU 宿主张量或带空洞/重叠步长的视图导致登记失败 | 除 `local_weights.py` 已完成本地加载的 Engram 宿主表外，其余已物化非 NPU 参数/缓冲一律拒绝；非稠密步长视图无法用单段字节区间表达，同样拒绝 | 排查 `find_non_npu_state_tensors` 与稠密步长报错日志，核对宿主卸载表初始化与视图连续性 |

## 对照源码

### 怎么开

- `processed layout` 判定位于 `_requires_processed_layout_transfer`：`model_config.quantization is not None`、`weight_nz_mode == 2`（先排除 `bool` 再判整值）或硬件权重策略为 `FORCE_NZ` 任一成立即返回 `True`；取不到昇腾配置或硬件策略时按 `False` 处理。`weight_nz_mode` 默认 `1`（仅允许 `0/1/2`），完整格式边界见[张量布局](tensor-layout.md)。
- 选中 `processed` 时在 `DEBUG` 级别打印 `uses post-load tensor layout transfer` 与后处理耗时；登记与直读后另在 `INFO` 级别输出有界 `RFork tensor layout summary`（含语义/物理摘要与至多 `3` 个代表张量）。
- 读前 MoE 包装还原仅在 `multistream_overlap_shared_expert` 为真（默认 `False`）且存在共享专家包装时生效；`processed` 路径直读后另调 `_refresh_rfork_flatquant_state` 刷新 FlatQuant 宿主标量，`checkpoint` 路径则在发布新源前重新调 `register_memory_region` 刷新登记。

### 会报什么错

- 同名张量冲突或容器键歧义：`RFork encountered conflicting tensor IDs in one model.` 或 `RFork found distinct container entries with one tensor ID label: ...`。
- 底层存储带空洞或元素重叠：`RFork cannot transfer a tensor with gapped or overlapping storage: ...`（`is_non_overlapping_dense_tensor` 允许无空洞的稠密转置视图，仅拒绝有空洞或自重叠步长）。
- 接收端改视图与形状核对：仅在 `numel` 一致时尝试 `view` 成源端形状；元素数不同报 `Weight shape mismatch`，无法 `view` 报 `Failed to reshape RFork tensor`，且直读前会再次复验稠密不重叠约束。

### 开销和什么时候别开

- 同一底层存储上的不同逻辑视图签名不同，会作为独立逻辑条目按项拉取；共享内核两阶段 BFS 对完全同签名的多处挂载只保留最短标准 ID。
- 排除名单 `_RUNTIME_ONLY_TENSOR_NAMES` 仅含 `topk_indices_buffer`、`_rope_derived_cos_cache` 与 `_rope_derived_sin_cache` 三项，仅切断命中属性名分支。
- `local_weights.py` 完成本地加载的 Engram 宿主表由 `get_local_tensor_ids` 豁免非 NPU 状态检查；未完成加载的宿主张量仍会被 `find_non_npu_state_tensors` 拒绝。

### 源码位置

下表逐行锚点归档核验于社区上游 `vllm-ascend@9228f19e`（当前 `main` 基线为 `d9945916`，另于 `rfork_loader.py#L604-L619` 增补 MLA `W_UV`/`W_UK_T` 稠密化处理 [C16]），路径相对 `vllm_ascend/`：

| 入口 | 对应职责 | 关键含义 |
| --- | --- | --- |
| `model_loader/rfork/rfork_loader.py#L729-L746` | `_requires_processed_layout_transfer` | 量化、`weight_nz_mode == 2`、`FORCE_NZ` 三条件分流 |
| `model_loader/rfork/rfork_loader.py#L562-L639` | 两道 MoE 临时上下文与 `_refresh_rfork_flatquant_state` | 读前摘共享专家包装、读后跳未量化 MoE 转置、FlatQuant 刷新；兼容 `quant_method` / `_quant_method` |
| `model_loader/rfork/rfork_loader.py#L805-L877` | 共享复用、空壳后处理加 `torch.npu.synchronize()`、先登记后借与收尾 | 异步转换落盘后再登记，避免与远端写入竞态 |
| `model_loader/weight_state.py#L88-L115`、`#L308-L502` | 稠密步长校验、三项排除名单与两阶段最短路径 BFS 内核 | `#16734` 抽离的共享内核，由 `rfork/tensor_layout.py` 重导出 |
| `model_loader/rfork/tensor_layout.py#L58-L258` | `build_structural_digest`、`log_tensor_layout_summary`、`reshape_tensor_to_seed_shape`、`find_non_npu_state_tensors` | RFork 协议侧结构摘要、有界布局日志、改视图与非 NPU 检查 |
| `model_loader/rfork/session.py#L490-L559` | `checkpoint` 路径当源前重登显存 | 防止读后后处理换掉底层存储地址 |
| `model_loader/rfork/transfer_backend.py#L780-L828` | 接收端改视图、读前稠密复验与布局摘要日志 | 核对清单后按需 `view`，读前再次校验步长 |
| `model_loader/rfork/local_weights.py#L61-L97` | Engram 宿主表加载、豁免与释放 | `get_local_tensor_ids` 豁免本地已加载 CPU 表 |
| `ops/fused_moe/routed_experts.py#L102-L145`、`shared_experts.py#L143-L185` | 未量化融合 MoE 后处理转置与共享专家一致性校验包装 | 解释两道 MoE 临时钩子的真实作用对象 |
| `tests/ut/model_loader/rfork/test_registration_cache_isolated.py#L63-L85` | 批上限 `2048` vs `4096` 排除 `topk_indices_buffer` 单测 | 覆盖不同批上限实例配对时的工作区隔离 |

**来源与结论对应：**

- 上游 RFork 官方指南（总体架构、派生权重与共享采集边界）及合入 PR `#16734`（共享 `weight_state.py` 枚举内核）、`#17366`（BFS 去重与结构摘要复用）[S1][S2][S3]。
- 三条件判定、两道 MoE 临时钩子、后处理流同步、FlatQuant 刷新及未量化 MoE/共享专家算子行为 [C4][C5][C6][C13][C14]。
- 共享内核稠密步长校验、三项排除名单、两阶段最短路径 BFS、结构摘要、改视图、非 NPU 校验与 Engram 豁免、以及 `checkpoint` 路径重登显存 [C7][C8][C9][C10][C11][C12]。
- 批上限 `2048` / `4096` 隔离单测 [C15]；`6 × 4` 转置例为教学示意设定 [A]；`16 MiB` vs `32 MiB` 工作区差额由单测维度静态推得 [D]；稀疏注意力拆分 `W_UV`/`W_UK_T` 释放原投影及未来新模型自定义临时缓冲需逐项核验 [I]。

**待核：**

- 未纳入 `_RUNTIME_ONLY_TENSOR_NAMES` 的第三方或新架构自定义运行期临时缓冲：须在目标模型上开启 `VLLM_LOGGING_LEVEL=DEBUG` 核对 `RFork tensor layout summary` 与双实例清单差集。
