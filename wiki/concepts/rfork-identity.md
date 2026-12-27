---
id: rfork-identity
title: RFork 身份匹配：同模型、同布局，还要同一份分片
type: feature
summary: >-
  跨卡直接把邻居显存里的裸字节抄过来，一旦借错切分、精度、排布或专家分片，轻则显存越界报错、重则静默吐出满屏乱码。本页用白话讲清社区上游 main（d9945916，逐行核验归档快照 9228f19e）的 64 位身份配对键（seed_key）怎样由配置指纹、张量结构摘要与本卡分片角色三层合成，以及五种「没借到」的精确分诊顺序。
aliases:
  - RFork fingerprint
  - RFork seed key
  - RFork 身份匹配
  - build_compatibility_fingerprint
  - build_seed_key
  - planner returned no compatible seed
  - compatibility fingerprint
  - RFork 部署指纹
  - RFork 兼容性指纹
  - is_draft_worker
  - structural_digest
  - RFork 结构摘要
  - sharded_dp_rank
  - model_deploy_strategy_name
  - seed_key
  - seed key
  - 匹配键
chapters: []
order: 40
sources:
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L242-L319'
  - 'vllm-ascend@9228f19e:docs/source/user_guide/feature_guide/rfork.md#L320-L411'
  - 'https://github.com/vllm-project/vllm-ascend/pull/12995'
  - 'https://github.com/vllm-project/vllm-ascend/pull/15439'
  - 'https://github.com/vllm-project/vllm-ascend/pull/16734'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/identity.py#L33-L180'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/identity.py#L182-L349'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/tensor_layout.py#L66-L86'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L153-L307'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/rfork_loader.py#L674-L957'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L48-L202'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/session.py#L588-L719'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/planner_client.py#L38-L205'
  - 'vllm-ascend@9228f19e:vllm_ascend/model_loader/rfork/config.py#L88-L192'
  - 'vllm-ascend@9228f19e:examples/rfork/rfork_planner.py#L44-L333'
verified:
  - main
evidence: C
relations:
  - to: rfork
    kind: builds-on
    note: 先知道源实例、协调器和借一次权重的完整步骤，再看两边凭什么配对
  - to: rfork-startup
    kind: builds-on
    note: 先看清启动流程把目的显存登记与结构摘要绑定排在借租约之前，再理解配对键何时生成
  - to: tensor-parallel
    kind: builds-on
    note: 配对键里的张量并行编号对应的就是 TP 把矩阵切成的那一份
  - to: expert-parallel
    kind: builds-on
    note: 专家并行编号区分每张卡放的是哪几个专家
  - to: ascend-model-onboarding
    kind: builds-on
    note: 配置指纹里的模型架构、量化描述与版本来源均取自标准模型上线的配置体系
  - to: cann-hccl
    kind: builds-on
    note: 并行组未初始化时会直接触发取编号失败回退，分片编号与底层通信组拓扑一一对应
contradicts: []
legacyAnchors:
  钥匙怎么算两次-sha256: 钥匙怎么算配置指纹结构摘要与最终键
  放到-glm-双机一次热启动要配-32-把钥匙: tp-编号相同为何仍不能互借专家分片
  常见误解: 配对键与分池隔离边界核对
  生产边界与防坑速查表: 配对键与分池隔离边界核对
updated: '2026-12-03'
---

## 借错邻居的权重，到底会发生什么灾难

先想一个线上最吓人的场面：集群里已经有实例 A 在跑同一个大模型，现在新实例 B 启动，打算通过 [RFork](rfork.md) 直接从 A 的高带宽显存里把权重字节按地址抄过来。如果你只凭「模型名字一样」就放行直读，会发生什么？

- **如果 A 是 2 卡切分、B 是 4 卡切分**：A 的 0 号卡存着矩阵的左半边，B 的 0 号卡只需要最左边四分之一——字节数根本对不上，直接越界或读崩；
- **如果 A 开了 8 位整数量化（W8A8）、B 跑 16 位浮点（BF16）**：A 显存里每个权重只占 1 字节且配了缩放系数，B 以为每 2 字节是一个浮点数，硬读进来做矩阵乘只会算出满屏胡言乱语；
- **最隐蔽的灾难发生在多专家（MoE）集群里**：假设 A 和 B 都是 16 卡专家并行，卡 1 和卡 9 的张量形状、数据类型、昇腾分形排布（NZ）**一模一样、连总字节数都分毫不差**，唯一区别是卡 1 存着第 18–35 号专家、卡 9 存着第 162–179 号专家。一旦卡 1 错借了卡 9 的显存，全程不会报任何形状错，实例 B 会健健康康启动上线，然后把用户请求路由到完全张冠李戴的专家上，静默输出灾难性乱码！

这就是为什么 RFork 绝不敢只靠「模型目录名相同」就牵线。在集群里，提供权重的实例 A 叫**源实例（Seed）**，替双方牵线的独立服务叫**协调器（Planner）**。A 的每张卡挂牌当源时，都会先为自己铸造一把 64 位十六进制的身份配对键——**`seed_key`**；新实例 B 的每张卡启动时，也各自铸造一把钥匙去找协调器。协调器压根不打开模型目录，只做最冷酷的字符串逐字比对：**差一个字符都不借。**

这把钥匙由三层信息按顺序合成：

- **第一层 · 配置指纹（`compatibility_fingerprint`）**：专门锁住那些「不一定改变张量形状、但会改变计算含义」的语义配置，包括协议版本、模型与部署策略标识、模型版本号、量化配置摘要、模型架构列表、旋转位置编码（RoPE）参数，以及影响派生权重或专家排列的有效 `kv_role` 与 `mix_placement`。
- **第二层 · 张量结构摘要（`structural_digest`）**：专门锁住本卡显存里真实要搬运的张量长什么样。等空模型搭好、做完布局准备并登记本卡显存时，把全部可传张量的稳定编号、形状、数据类型（`dtype`）与昇腾 NPU 存储格式打成一个密码学摘要，把切分后的真实形状与昇腾分形排布（NZ）全部焊死。
- **第三层 · 本卡分片编号与角色**：锁死这张卡到底要拿全模型里的哪一份分片（张量并行号 `tp_rank`，以及按条件进入的流水线号 `pp_rank`、专家并行号 `ep_rank`、跨数据并行分片号 `sharded_dp_rank`），以及它究竟是主模型还是投机解码（[Speculative Decoding](speculative-decoding.md)，先由小草稿模型猜后续词元再交主模型批量验证）里的草稿模型。

把这三层摆到图里，为什么实例 B 四把钥匙全对上、而实例 C 一把都配不上，一眼就清楚：

```wiki-diagram
file: rfork-identity
```

图里最值得盯住的是实例 C：它跑的是和 A 完全相同的模型，卡数也一样，唯一区别是加载了未量化的 16 位浮点（BF16）版本。精度与量化配置一变，C 算出的指纹立刻从 F 变成了 G，分片编号哪怕一模一样也绝不会被误配。

同时记住边界：**配对键只描述「模型怎么建、怎么切、怎么排」，和将来用户发什么请求毫无关系。** 请求是 37 个 token 还是 1000 个 token、请求编号是多少，统统不进钥匙。

## 为什么要逐字配钥匙，而不是看模型路径

因为 RFork 跨卡抄过来的是显存里的**裸字节**，抄完直接进推理计算，中间没有任何一步会替你把「切错、量化错、排布错的字节」修对。哪怕是硬盘上同一个模型目录，在不同实例显存里的字节排布也经常截然不同：张量并行 2 卡和 4 卡切出的矩阵宽窄不同；8 位量化和 16 位浮点的单权重字节宽度与辅助缩放张量不同；昇腾分形排布（NZ，详见[张量布局](rfork-layout.md)）和普通行优先（ND）的字节排列顺序也不同。

协调器用纯字符串等值匹配，好处是 A 和 B 完全不需要提前私下商量——只要两边配置语义、可传张量清单与分片角色一模一样，各自算出来的 64 位配对键必然逐字相同。它的两面边界同样鲜明：**策略偏保守**，只要 `model_url` 或 `model_deploy_strategy_name` 差一个字符就会拆进两个池子回退读盘；但另一方面，**它管的是结构和语义，不管文件内容校验和**（后文会细拆这道红线）。四道关卡各司其职：

| 关卡 | 回答的核心问题 | 细则位置 |
| --- | --- | --- |
| 配置指纹 + 结构摘要 | 两边模型语义、切分形状与昇腾存储格式能不能互换 | 本页 |
| 最终配对键（`seed_key`） | 要的是其中哪一张分片，主模型还是草稿模型 | 本页 |
| 五门张量清单核对 | 每个张量的名字、形状、类型、NPU 格式与总字节数是否严丝合缝 | [传输与内存](rfork-transfer.md) |
| 防误删租约（Lease） | 这个源实例此刻还有没有名额、能不能保证显存不释放 | [租约与生命周期](rfork-lifecycle.md) |

## 钥匙怎么算：配置指纹、结构摘要与最终键

每一层摘要用的都是 **SHA-256** 密码学哈希算法：它把任意一段规范化文本压成固定 **256 位**（写成十六进制正好 **64 个字符**）。同样的输入永远吐出同样的 64 位串；输入哪怕改了一个标点或大小写，输出就会面目全非（雪崩效应），且无法从摘要反推原文。

从原始配置到最终配对键依次走三步：

1. **先算配置指纹（`compatibility_fingerprint`）**：把协议版本、模型与策略标识、模型版本、架构列表、RoPE 与布局语义整理成按键名排序、不含多余空格的规范 JSON；若有量化配置，先单独算一次 SHA-256 填进 `quantization_config`，再对整份 JSON 算 SHA-256。
2. **再从显存登记清单算结构摘要（`structural_digest`）**：等本卡搭好空模型、跑完必要布局转换并向传输引擎登记目的显存时，把全部可传张量的稳定编号、形状、`dtype` 和 NPU 存储格式按名排序写成规范清单，算一次 SHA-256。
3. **最后与本卡分片和角色合铸配对键（`seed_key`）**：把两层摘要、模型地址、策略名、四项分片编号和 `is_draft_model` 写成排序无空格 JSON，算最终的 SHA-256。

下面用一份**三键简化玩具输入**亲手体验规范 JSON 与 SHA-256 的雪崩效应（真实主线的 `dtype` 与切分尺寸是在结构摘要层捕获的，这里故意压缩成三键，方便你直接复制到终端复算前 12 位）：

| 场景（三键排序无空格 JSON 示意） | 可直接复算的 JSON 输入（后三行 `$FP` 代入首行完整 64 位指纹） | SHA-256 前 12 位 |
| --- | --- | --- |
| A 的简化指纹 | `{"dtype":"torch.bfloat16","model_url":"demo/model","tensor_world_size":2}` | `89f742e1f557…` |
| 只换数值类型 | `{"dtype":"torch.float16","model_url":"demo/model","tensor_world_size":2}` | `12e7efe7fe5f…` |
| 只换张量并行卡数 | `{"dtype":"torch.bfloat16","model_url":"demo/model","tensor_world_size":4}` | `9de863023bcd…` |
| A 卡 0 主模型简化钥匙 | `{"compatibility_fingerprint":"$FP","is_draft_model":false,"tp_rank":0}` | `dede34effc6f…` |
| A 卡 1 主模型简化钥匙 | `{"compatibility_fingerprint":"$FP","is_draft_model":false,"tp_rank":1}` | `02326ee44ee1…` |
| 只把角色换成草稿 | `{"compatibility_fingerprint":"$FP","is_draft_model":true,"tp_rank":0}` | `f224feb19fec…` |

$$\text{seed\_key} = \text{SHA256}(\text{canonical\_json}(\text{compatibility\_fingerprint},\ \text{structural\_digest},\ \text{ranks},\ \text{is\_draft\_model},\ \dots))$$

复算后三行时，把 `$FP` 换成首行完整的 64 位串 `89f742e1f557c60422beb58b6a52b43aac5fa4d7f08ef208d8f0c48e62f3f5ef` 就能得到完全一致的结果（真实主线的 `build_seed_key` 还会额外并入 `structural_digest`、`model_url`、`model_deploy_strategy_name`、`pp_rank`、`ep_rank` 与 `sharded_dp_rank` 六项）。

这六行揭示了排错时最关键的三条规律：**相同输入必然算得相同钥匙；任何微小改动（哪怕同为 2 字节的 `float16` 与 `bfloat16`）都绝无「差不多」；而日志里只印哈希串，看不出究竟差在哪一项。** 好在三层结构让排错可以逐层缩小包围圈：同实例所有卡的配置指纹一致，结构摘要反映本卡张量清单，分片编号与角色最后才合进去——排错时先比配置指纹，再比结构摘要，最后核分片编号和角色，立刻能定位哪一层分了叉。

## 部署指纹里写了什么

在 `main`（当前基线 `d9945916`，逐行核验归档快照 `9228f19e`）主基线中，配置指纹与结构摘要分工非常克制。**配置指纹**只锁那几项「可能改权重语义、却未必改张量形状」的字段；而权重精度 `dtype`、张量/流水/专家并行切分尺寸、昇腾 NZ 转换与后处理开关（流同步边界见[CANN Runtime 与任务下发调优](ascend-runtime-and-tuning.md)）本身**并不直接塞进配置指纹**，而是在预登记显存时交由**结构摘要**按真实可传张量清单自动捕获。只要某个开关确实改了可传张量的名字、形状、`dtype` 或 NPU 格式，结构摘要就会自动变化并分池；如果开关虽然不同但最终可传张量清单丝毫未变，结构摘要就会保持一致：

```wiki-diagram
file: rfork-fig-two-layer-hash
```

| 组别 | 放进去的内容 | 排错时要留神 |
| --- | --- | --- |
| 协议与模型标识 | `rfork_protocol_version`（当前为 `1`）、`model_url`、`model_deploy_strategy_name` | 只作纯文本分池，RFork 不拿 `model_url` 下载；差一个字符就会拆成两个池 |
| 模型版本 | `model_revision`：先查 `hf_config` / `hf_text_config` 的 `_commit_hash` / `commit_hash`，再回退 `model_config.revision` / `model_revision`，最后查 `hf_config` / `hf_text_config` 的 `revision` | 本地目录通常没有提交号，两边都为空也算「一致」，不能拿它证明文件内容没变 |
| 量化配置摘要 | `quantization_config`：优先取 `hf_quant_config`，否则依次查 `hf_config` 与 `hf_text_config` 的 `quantization_config`，规范化后取 SHA-256 | 只读模型配置对象里的量化字段，**不读取** ModelSlim 外置逐层描述文件 |
| 模型架构与位置编码 | `architecture`（取 `architectures` 列表或 `model_config` 架构字段，不含独立 `model_type`）、`rope`（RoPE 缩放与 theta 等规范描述） | 草稿模型按自己的配置独立计算，通常和主模型指纹不同 |
| 昇腾布局语义 | `weight_layout` 下的有效 `kv_role`（预填充/解码 P/D 角色会影响稀疏与多头潜在注意力 SFA/MLA 派生权重）与 `mix_placement`（可能在不改形状下重排专家） | P/D 角色或 `mix_placement` 不同，指纹必然不同 |
| 张量结构摘要（第二层） | 目的显存登记时对全部可传张量的稳定 ID、形状、`dtype`、NPU 存储格式按名排序取 SHA-256 | 仅捕获最终可传清单差异；仍不读取磁盘或显存里的权重数值字节 |

**算哈希前先做严格规范化**：字典按键名排序（如果不同键规范化后撞成同一个字符串标签，比如整数 `1` 和字符串 `"1"`，直接抛 `ValueError` 拒绝模糊覆盖），集合排成固定顺序，数值类型统一写成 `torch.bfloat16` 这类稳定字符串，枚举只取名字，绝不塞进进程内存地址这种每次重启都会变的噪声；一旦发现容器循环引用自身，也会直接报错停止展开。

还要格外盯住**外部量化描述文件**：昇腾上的 W8A8 权重常由 ModelSlim 工具导出，逐层精度有时写在模型目录里单独的外部描述文件里；配置指纹**只看模型配置对象自带的量化字段，不读外置文件**。所以逐层精度有没有进指纹，取决于该模型包的 `config.json` 本身有没有写量化配置。

## 分片编号和角色：要的是其中哪一份

配置指纹和结构摘要回答「整套模型能不能互换」，但一个大模型切成多张卡后，新实例 B 的每张卡只想要属于自己的那一份。所以 `seed_key` 在两层摘要之外，还会拼入本卡分片编号与主/草稿角色（并再次写入 `model_url` 与 `model_deploy_strategy_name`）：

| 身份项 | 进不进配对键 | 为什么要这样设计 |
| --- | --- | --- |
| 张量并行号（`tp_rank`） | 直接进 | 同一个大矩阵的不同切片落在不同卡上，绝不能错借 |
| 流水线并行号（`pp_rank`） | 流水线分段数 `> 1` 时才进，否则记空 | 不同段存放的是模型里完全不同的层 |
| 专家并行号（`ep_rank`） | 开启专家并行且模型未标成「非 MoE」时才进 | 同形状的专家张量在不同卡上装的是完全不同的专家 |
| 跨数据并行分片号（`sharded_dp_rank`） | 仅当权重跨数据并行（DP）组切分时进入（四个细粒度 TP 并行度中任一为非布尔整数 `> 1`，或 `data_parallel_size` 为非布尔整数 `> 1` 且 `is_moe_model` 不为 `False`）；纯复制 DP 记空 | 既防跨 DP 切分的不同专家/模块互相污染，又让纯复制 DP 各组继续共享同一个源池 |
| 主 / 草稿角色（`is_draft_model`） | 直接进 | 主模型与投机解码草稿模型是两套完全不同的权重清单 |
| 全局卡号（`global_rank`） | **不进**（只用于双槽源端口公式与日志标卡） | 不应拿进程全局顺序挡住跨实例互借 |
| 机器 IP 地址 | **不进** | 同配置跨节点实例本来就可以互借；有效 P/D `kv_role` 已在配置指纹里隔离 |

获取 `pp_rank` 或 `ep_rank` 时，如果底层通信组（由 [CANN 与 HCCL](cann-hccl.md) 在 Worker 启动早期建立）尚未初始化，会立刻抛 `RuntimeError` 而不会偷偷填成空值。这种可恢复异常会被加载器兜住：打印回退警告并改走标准[新模型上线](ascend-model-onboarding.md)的磁盘加载路径，进程照常启动（由于会话还没建起来，回退后不当源实例）。这和缺少三项必填配置截然不同——缺必填会直接抛 `RForkConfigurationError` 中止启动，绝不回退（完整启动次序见[启动路径](rfork-startup.md)）。

**怎么识别自己是不是草稿模型？** 加载器会依次检查当前 `model_config`、`vllm_config.model_config` 和 `vllm_config.scheduler_config`：只要任一对象的 `runner_type == "draft"`，或者 `hf_config` / `hf_text_config` 的 `model_type` 以 `_mtp` 结尾、`architectures` 含 `MTPModel` 后缀，就判为草稿。同一个 Worker 内主模型与草稿各自开独立会话、各自算配对键；只有当草稿的全部可传张量都已经和刚装好的主模型共用底层显存时，才直接走共享捷径（日志记为 `source=shared_target`），连协调器都不用问。

## 一个实例的几张卡，各借各的

设想新实例 B 是 4 卡张量并行（TP4）。B 的四个 Worker 进程是**各自拿着自己的 `seed_key` 独立去问协调器**的，集群里并没有「把整台 B 整体绑定给某一台 A」的全局锁。协调器每次只认这一把钥匙：在挂了同把钥匙且还有空余名额的源实例里挑一个。仓库示例协调器默认每个源只有 `1` 个并发名额，挑选策略默认 `fifo`（优先挑最后心跳最早的源），也可设成 `lru`（挑最久没被借过的源），两者都不做跨卡打包分配。

因此，如果集群里同时有两台**加载了完全相同权重内容且布局一致**的同构源实例 A1、A2，B 的卡 0 从 A1 借、卡 1 从 A2 借，这种跨实例拼合完全合法：配对键一致且底层权重同源时，A1 卡 1 和 A2 卡 1 显存里的字节本来就一模一样。四张卡能严丝合缝拼回一个完整模型，靠的是每张卡各自的 `seed_key`、五门清单核对与同源权重内容，而不是「四张卡必须全从同一台机器拿」。

## 钥匙对上了，也不能证明权重内容一样

务必牢记配对键的盲区：配置指纹和张量结构摘要只扫配置字段和张量元数据，**绝不会把几百 GiB 权重字节读出来算内容校验和，也没有把 RFork 自己的 Git 提交号写进去**。如果运维在同一个磁盘路径下悄悄把权重文件换成了微调后的新版本，而 `model_url`、`model_revision`、配置字段以及每个张量的形状、类型、存储格式全都一模一样，两边照样会算出完全相同的 `seed_key`，甚至后续五门张量清单核对也会一路绿灯放行（清单只验名字、形状、类型、格式与字节数，不验具体浮点值，见[传输与内存](rfork-transfer.md)）。

因此生产维护必须养成两条铁律：**第一**，权重换版或升级 RFork 传输逻辑、张量采集规则与派生权重含义后，务必更换一个新的 `model_deploy_strategy_name`，一键把新旧实例彻底拆成两个互不串门的池子，并补跑输出一致性验收；**第二**，千万别为了绕过某个形状报错就随手把字段从指纹里删掉——像单批最大词元数 `max_num_batched_tokens` 不进指纹，是因为关联的运行期工作区被明确放进了「留在本机、不跨卡传输」的排除名单（见[张量布局](rfork-layout.md)）。

## 「没借到」要分清：钥匙没算出来、匹配不到，还是根本没问成

看到日志里打出一句「没借到源、改走本地加载」，别急着去骂协调器——很多时候请求压根还没发出去！先顺着这张决策流看清上游 `main`（当前基线 `d9945916`，归档快照 `9228f19e`）的真实执行顺序与五类出口：

```wiki-diagram
file: rfork-identity-flow
```

单张卡严格按四步推进：① 先**建会话并算配置指纹**；② 再**搭空模型并按需完成布局转换**；③ 接着**登记本卡目的显存、绑定结构摘要并合铸最终 `seed_key`**；④ **最后**才带着这把钥匙向协调器发起借用。五类结果必须分清：

- **缺三项必填或严格项非法（直接中止，不回退）**：缺 `model_url`、`model_deploy_strategy_name`、`rfork_scheduler_url` 任一项，或严格配置非法，直接抛 `RForkConfigurationError` 中止启动。
- **问协调器前的会话或登记报错**：包括建会话时并行组未初始化、指纹自引用或歧义键冲突、显存登记失败，以及会话自身拒绝发起申请（关停事件已置位、旧归还线程仍存活、残留未结清租约或状态不在 `REGISTERED`）。前两类按可恢复异常走清理回退（建会话前失败则回退后不当源），会话拒发则按未命中转本地加载。
- **发了请求但没问成或校验/续租失败**：网络异常、协调器回非 `200`/`404`，或即便回了 `200` 但在校验端口/卡号/可选 `LEASE_TTL_SEC` 或拉起后台续租线程时失败（此时刚拿到的租约会立刻安排后台归还）。注意：若借源已返回 `200` 并在后续组装源端元数据 URL 时因端口冲突或含凭据抛 `ValueError`，则直接落入 `RFork transfer failed` 回退汇总，而非此处的 `loading locally` 未命中支路（见[报错排查](rfork-troubleshooting.md#明明有源实例却没借到分清五种未命中原因)）。
- **协调器明确说没有（`404`）**：钥匙下暂无可用源（包括首次冷启动尚无登记、源名额占满，或超过 `60` 秒无心跳转入排空态 `draining`）。
- **借到了（`200` 且全检通过）**：会话切入 `LEASED`，正式去拉清单并直读权重。

除第一类直接中止以及走 `RFork transfer failed` 回退汇总的可恢复异常外，上述未命中分支都会在最后汇总打出一条 `RFork %s seed acquisition was unsuccessful; loading locally.`（仅 `tp_rank == 0` 打 `INFO`，客户端自己的 `404` 只打 `DEBUG`），随后退回本地读盘并在条件满足时尝试发布成新源。排错按以下五步从前到后筛（也可结合[推理工作台](#/tools)与[RFork 排障](rfork-troubleshooting.md)定位）：

1. 先看进程是否抛 `RForkConfigurationError` 中止：若是，补齐三项必填或修正非法严格参数。
2. 未中止时先搜 `RFork transfer failed` 警告：若原文指向并行组未就绪、指纹冲突、`destination registration failed.` 或源 URL 构造 `ValueError`，说明走的是异常回退分支而非普通未命中。
3. 再搜 `RFork planner seed acquisition failed` 警告与会话报错：排查网络、响应头、端口/rank/TTL 校验或续租线程异常。
4. 核对两端哈希：`tp_rank == 0` 在建会话时打 `fingerprint`，登记绑定后打 `RFork %s seed identity bound: seed_key=..., structural_digest=...`；先比配置指纹，再比结构摘要。
5. 两层摘要全对上后，再查源实例 A 是否完成首次登记且正常心跳、名额是否占满、两端是否连向同一个协调器；全部排除才是正常的首次冷启动未命中（完整排障手册见[报错排查](rfork-troubleshooting.md)）。

## TP 编号相同，为何仍不能互借专家分片

回到开篇提到的最隐蔽事故：设想一套跨两台 8 卡机器共 16 卡的混合专家（MoE）部署，采用 **8 卡张量并行（TP8）+ 2 组数据并行（DP2）+ 16 卡专家并行（EP16）**、流水线分段 `PP = 1`。所有 16 张卡合组成一个 EP16 专家组，每张卡的组内专家编号正好等于全局卡号 $r \in \{0, 1, \dots, 15\}$；同时跨 DP 切分了 MoE 专家，因此 `sharded_dp_rank` 也会写入配对键（节点 0 为 `0`，节点 1 为 `1`）：

$$\text{tp\_rank} = r \bmod 8, \qquad \text{ep\_rank} = r, \qquad \text{pp\_rank} = \text{None}\ (\text{PP}=1)$$

| 全局卡号 $r$ | $\text{tp\_rank} = r \bmod 8$ | $\text{ep\_rank} = r$ | `sharded_dp_rank` | 最终配对键是否相同 |
| --- | --- | --- | --- | --- |
| 第 1 号卡 | `1` | `1` | `0` | 基准 |
| 第 9 号卡 | `1` | `9` | `1` | **不同**（TP 号相同，但专家分片号与跨 DP 分片号不同） |

第 1 号卡和第 9 号卡的 `tp_rank` 都是 `1`，注意力层和稠密层存的确实是同一份切片；但它们各自存着完全不同的专家子集，而且两张卡上专家张量的形状、`dtype` 与昇腾 NZ 格式一模一样——**结构摘要和五门清单核对都拦不住，全靠 `ep_rank` 与 `sharded_dp_rank` 拆成两把不同的 `seed_key`，才能死死锁住 B 的第 $r$ 号卡只借 A 的第 $r$ 号卡。**

同时注意两个运维细节：一是 `INFO` 级别的指纹、绑定 `seed_key` 和未命中汇总日志只在 `tp_rank == 0` 的 Worker 上打印（本拓扑为第 0 号和第 8 号卡），其余 14 张卡全在 `DEBUG` 级别；二是单套 DP2 实例只是内部两组，全集群还没有同身份热源时，首次冷启动必然回退读盘（历史上双机 16 卡 `GLM-5.3-Flash` 叠加 3 步 MTP 共 32 把钥匙与显存开销的专项推演，已归档至[分册六：双机 16 卡 RFork 推演](glm-5-3-flash-ascend-runtime.md#双机-16-卡-rfork-同构扩容推演与两本账)）。

## 配对键与分池隔离边界核对

排查「明明同模型却配不上」或担心「同结构不同权重误借」时，先逐条核对以下红线：

| 常见现象或误解 | 底层真实机制与风险 | 推荐处理策略 |
| --- | --- | --- |
| 以为「`seed_key` 就是模型路径」 | 配对键是由配置指纹、结构摘要、分片编号与主/草稿角色合铸的 64 位 SHA-256；`model_url` 只是其中一项纯文本标签 | 先分别核对配置指纹与结构摘要，再核对并行分片号和角色 |
| 以为「指纹与结构摘要相同，权重数值就一定一致」 | 两层摘要和五门清单都只验元数据，不读磁盘字节、不含 RFork 代码提交号，也不读 ModelSlim 外置量化文件 | 同路径替换等形状权重或升级 RFork 代码时，务必更换 `model_deploy_strategy_name` 并跑输出一致性验证 |
| 以为「EP16 直接写死在配置指纹里」 | 配置指纹不单列 EP 组大小；EP 切出的每卡专家形状由结构摘要捕获，哪张卡拿哪组专家由 `ep_rank` 与 `sharded_dp_rank` 锁定 | 多专家模型排查跨组错配时，同时核对结构摘要与 `ep_rank` / `sharded_dp_rank` |
| 以为「两边全局卡号（`global_rank`）必须一致才能借」 | `global_rank` 不进入 `seed_key`，只用于双槽源端口计算与日志标卡 | 允许跨实例按分片拼合借用，别用全局卡号判断能不能配对 |
| 以为「看日志里的哈希就能知道哪项配置不同」 | SHA-256 不可逆，日志只打印哈希值不打印原文 | 把两端启动配置、模型版本、量化字段与布局日志逐项并排比对，必要时开 `rfork_model_identity_headers` 辅助观测 |
| 以为「改了并发参数就一定会换 `seed_key`」 | `max_num_batched_tokens` 不进指纹，关联的运行期工作区与 RoPE 派生缓存走本地排除名单，不参与跨卡传输 | 勿凭感觉推广为「所有并发参数都兼容」，切忌为绕报错私删指纹字段 |

## 对照源码

### 怎么开

身份匹配没有独立开关，启用 `--load-format rfork` 即自动参与计算。三项必填配置为 `model_url`（环境变量 `MODEL_URL`）、`model_deploy_strategy_name`（`MODEL_DEPLOY_STRATEGY_NAME`）与 `rfork_scheduler_url`（`RFORK_SCHEDULER_URL`），默认空串，缺任一项在建会话时抛 `RForkConfigurationError` 直接中止启动，不被回退保护吞掉（全部 `13` 项设置见[配置与部署](rfork-config.md)）。

升级传输逻辑或更换同形状权重包需要分池隔离时，更换 `model_deploy_strategy_name` 即可（它同时进入配置指纹与 `seed_key`）。若需要在发给协调器的请求头里附带明文标识辅助观测，可开启 `rfork_model_identity_headers: true`（或环境变量 `RFORK_MODEL_IDENTITY_HEADERS=1`），每次请求会在 `SEED_KEY` 之外额外附带 ASCII 编码的 `MODEL_URL`、`DEPLOY_STRATEGY` 与 `IS_DRAFT`；当前主线已将草稿标记字段名统一为 `is_draft_model`（早期旧版曾用 `is_draft_worker`）。

### 会报什么错

| 发生阶段 | 日志或报错原文（节选） | 含义与后果 |
| --- | --- | --- |
| 建会话 | `RForkConfigurationError: rfork_scheduler_url is required; configure it with model_loader_extra_config or RFORK_SCHEDULER_URL` | 缺少协调器地址；**直接中止启动**（不回退） |
| 建会话 | `RForkConfigurationError: RFork requires non-empty model_url and model_deploy_strategy_name` | 缺模型身份串或策略名；**直接中止启动** |
| 算 `seed_key` | `RuntimeError: RFork seed key requires a bound structural digest` | 未经 `register_destination` 绑定结构摘要就访问 `seed_key` |
| 算指纹 | `ValueError: RFork fingerprint value contains a recursive reference` / `RFork fingerprint dict has distinct keys with one label` | 指纹描述存在循环引用或不同键规范化冲突；被回退保护接住后退回读盘 |
| 取并行编号 | `RuntimeError: Expert parallelism is enabled, but the EP group is not initialized.` / `Pipeline parallelism is enabled, but the PP group is not initialized.` | 开启 EP 或 PP>1 但底层并行组未建好；被接住后退回读盘 |
| 回退清理失败 | `RuntimeError: RFork fallback aborted because seed service or registered memory cleanup failed; tensor owners remain retained. Refusing to allocate a second model while old weights are pinned.` | 清理最多试 2 次仍未清净，拒绝分配第二份模型直接中止 |
| 会话拒绝申请 | `RFork seed acquisition requires registered buffers; state=...`（关停、归还线程存活或残留旧租约则直接返回 `False`） | 会话未处于可申请状态，压根未向协调器发请求 |
| 问协调器（`404`） | `RFork planner has no available seed for seed_key=...`（`DEBUG`） | `GET /get_seed` 回 `404`：无匹配可用源或名额已满 |
| 问协调器或建续租失败 | `RFork planner seed acquisition failed: ...` / `RFork could not start the lease renewal worker.` | 状态码非 `200`/`404`、响应头缺项、端口（`<=0` 或 `>65535`）/rank/可选 `LEASE_TTL_SEC` 非法，或续租线程拉起失败（已获租约立即后台归还） |
| 未命中汇总 | `planner returned no compatible seed` → `RFork %s seed acquisition was unsuccessful; loading locally.` | `tp_rank == 0` 打 `INFO`、其余打 `DEBUG`；转默认本地加载（`source=local`），满足条件后尝试发布源 |
| 源首次登记被拒 | `RFork seed service startup failed for global_rank=%s: planner rejected the initial seed advertisement: ...` | 永久拒绝（`REJECTED`）不当源；暂态（`RETRYABLE`）则保持 `SERVING` 由心跳线程补报 |
| 心跳暂态失败 | `RFork planner seed heartbeat is temporarily unavailable for seed_key=...` | 持续后台重试；收到 `REJECTED` 或服务退出则停心跳并按开关尝试撤回 |

### 开销和什么时候别开

- 配置指纹和结构摘要只哈希配置与张量清单元数据，**不读权重字节、不算内容校验和、不含 RFork 代码提交号**，计算开销极低，但不能替代权重版本管理与输出一致性验证 [D]。
- `max_num_batched_tokens` 不进指纹，关联的 `topk_indices_buffer` 与 RoPE 派生缓存由排除名单留在本地不传；切勿为绕过形状报错随意删减指纹字段 [I]。
- 只有一个实例的冷启动必然未命中，钥匙算得再对也没有热源可借；修改传输协议、张量采集规则或派生权重语义后，必须更换 `model_deploy_strategy_name` 隔离旧池。

### 源码位置

下表逐行锚点归档核验于社区上游 `vllm-ascend@9228f19e`（当前 `main` 基线为 `d9945916`），路径均相对 `vllm_ascend/model_loader/rfork/`（除非另注）：

| 位置 | 对应职责 |
| --- | --- |
| `identity.py#L33-L180` | `_canonicalize_fingerprint_value`（排序、定序、循环引用与歧义键 `ValueError`）、架构列表、RoPE 与模型版本查找 |
| `identity.py#L182-L349` | `_get_effective_kv_role`、量化摘要、`build_compatibility_fingerprint`（`ensure_ascii=True`）、`_resolve_sharded_dp_rank`（非布尔整数 `size > 1`）与 `build_seed_key`（`ensure_ascii=False` 汇总九项） |
| `tensor_layout.py#L66-L86` | `build_structural_digest`：按名排序汇总可传张量 ID、形状、规范化 `dtype` 与 NPU 格式取 SHA-256 |
| `rfork_loader.py#L153-L307` | 汇总 rank（`tp_rank == 0`）、三处配置草稿判定、`_build_rfork_identity` 与 `_get_ep_rank` / `_get_pp_rank` |
| `rfork_loader.py#L674-L957` | `_ensure_rfork_session`、先搭模型再预登记绑定结构摘要后借租约、`RForkConfigurationError` 中止与可恢复回退保护 |
| `session.py#L48-L202`、`#L588-L719` | 双槽端口、三项必填校验、`acquire_seed` 状态守卫与续租线程启动、首次登记与心跳重试 |
| `planner_client.py#L38-L205` | `bind_structural_digest`、`seed_key` 属性、`acquire_seed` 响应头/端口/TTL 校验与可读身份头 |
| `config.py#L88-L192` | `rfork_model_identity_headers` 与三项必填配置的解析及严格校验 |
| `examples/rfork/rfork_planner.py#L44-L333` | 示例协调器默认值、`fifo`/`lru` 选源、`draining` 清理与 `400`/`404` 路由 |

**来源与结论对应：**

- 上游官方匹配机制、协调器职责、投机解码、升级滚动重启与排错说明，以及演进 PR `#12995`、`#15439`、`#16734` [S1][S2][S3][S4][S5]。
- 配置指纹规范化（含自引用与歧义键报错）、版本与量化摘要提取、`sharded_dp_rank` 判定与最终 `seed_key` 组装 [C6][C7]。
- 显存登记期张量结构摘要生成，以及三处草稿判定、并行组编号提取、先登记再借租约与回退保护 [C8][C9][C10]。
- 会话守卫、续租拉起、首次上报与心跳、协调器客户端响应校验、可读身份头及示例协调器选源与 `404` 行为 [C11][C12][C13][C14][C15]。

**待核：**

1. 现场量化权重包的 `config.json` 是否内置量化字段，决定外置 ModelSlim 逐层精度描述是否进入配置指纹。
2. 生产环境协调器的真实选源策略、状态码约定与是否返回 `LEASE_TTL_SEC` 驱动自动续租：仓库仅含示例协调器。
