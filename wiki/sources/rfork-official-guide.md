---
id: rfork-official-guide
title: RFork 官网核读：原图、核心章节与上游演进差异
type: source
summary: >-
  对照社区上游 main（8d6180e2）官方指南、v0.30.0（c09d3e20）与历史旧指南快照（baa023ad），说明身份、端口、租约、绕过条件与布局协议的演进差异，避免把移动的 latest 或过时模型表当成现行验收证明。
aliases:
  - RFork 官网
  - RFork 官方文档
  - RFork 官方图
  - RFork 官方已测模型
  - RFork 官方指南
  - rfork_flowchart
chapters: []
order: 120
sources:
  - >-
    https://docs.vllm.ai/projects/ascend/en/latest/user_guide/feature_guide/rfork.html
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/rfork_loader.py#L641-L957'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/identity.py#L229-L349'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/config.py#L11-L192'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/transfer_backend.py#L227-L273'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/transfer_backend.py#L491-L551'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/transfer_backend.py#L641-L694'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/seed_server.py#L128-L198'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/session.py#L490-L659'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/safety.py#L9-L21'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/rfork_loader.py#L729-L774'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/transfer_backend.py#L807-L876'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/transfer_backend.py#L368-L375'
  - 'vllm-ascend@8d6180e2:vllm_ascend/attention/sfa_v1.py#L990-L1015'
  - 'vllm-ascend@8d6180e2:docs/source/user_guide/feature_guide/rfork.md#L1-L561'
  - 'vllm-ascend@baa023ad:docs/source/user_guide/feature_guide/rfork.md#L1-L155'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/rfork.md#L1-L239'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/planner_client.py#L137-L287'
  - 'vllm-ascend@c09d3e20:vllm_ascend/model_loader/rfork/rfork_loader.py#L600-L710'
  - 'vllm-ascend@c09d3e20:vllm_ascend/model_loader/rfork/planner_client.py#L117-L245'
  - 'vllm-ascend@c09d3e20:vllm_ascend/model_loader/rfork/session.py#L261-L364'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/planner_client.py#L288-L391'
  - 'vllm-ascend@8d6180e2:vllm_ascend/model_loader/rfork/session.py#L660-L685'
relations:
  - to: rfork
    kind: builds-on
    note: 官方指南是概览；RFork 专题各页结合上游 main 源码展开实现细节与边界
  - to: rfork-config
    kind: builds-on
    note: 官网最小命令没有覆盖全部参数和依赖契约
  - to: rfork-maintenance
    kind: builds-on
    note: 官网 latest 会随上游演进变化，排查须先固定对应的 commit 与版本
  - to: rfork-layout
    kind: builds-on
    note: 官网核读页对量化派生权重和最终张量状态的说明，依赖布局页展开的布局准备与张量采集机制。
verified:
  - main
evidence: C
contradicts: []
legacyAnchors:
  新官方指南补充了什么rc2-要怎样部署: 新官方指南补充了什么与-v0300-有何边界差异
  旧官网与工作版有哪些排错差异: 旧官网与上游主线有哪些排错差异
  官方已测模型不等于本工作版已验收: 官方已测模型不等于当前主线已验收
updated: '2026-11-19'
rawSources:
  - >-
    raw/sha256-5a3d1509370c0488f838bfde17afe07b9813ab965e64c2d95ea3297c6ce033b6.md
---

## 用哪份指南对照哪份实现？

**官网指南帮你理解 RFork 想做什么、怎么用；实际行为始终以社区上游 `vllm-ascend` 固定提交的源码为准（本核读档固定对照历史 `main@8d6180e2` 快照，现行专题主线已推进至 `main@9228f19e`）。** RFork 让新实例直接通过高速网络，按显存地址从身份相同的在跑实例（称为**源实例 / seed**）复制现成权重，并由**协调器（Planner）**负责配对可用源与签发**防误删租约（lease）**，借不到再退回磁盘加载；机制总览见[总览](../concepts/rfork.md)。

本页分两层展开：先提炼社区上游 `main@8d6180e2` 快照与 `v0.30.0@c09d3e20` 官方指南的核心核读要点。随后各节保留早期旧官网快照（`baa023ad`）与上游实现的差异对照，并附历史已测模型表与流程图（Flowchart）原图解读，避免把旧文中的五项参数表或分隔符 key 套到现行代码上。

`latest` 是会移动的网站地址。下面引用社区源码中的固定指南提交，不据此断言线上网站正由哪个提交构建；设备效果仍需真实部署验证。

## 新官方指南补充了什么，与 v0.30.0 有何边界差异？

社区上游 `vllm-ascend@8d6180e2` 的官方指南（经 PR `#20876`、`#21333`、`#21707` 补齐）已与当前实现基本对齐，重点涵盖以下四块：

- **13 项客户端配置与构造期校验**：加载器构造时即校验严格字段（未知键打 warning），非法类型或越界值直接抛 `RForkConfigurationError` 中止，早于后续绕过判断。支持 8 个环境变量回退（如 `MODEL_URL`、`MODEL_DEPLOY_STRATEGY_NAME`、`RFORK_SCHEDULER_URL`、`RFORK_MODEL_IDENTITY_HEADERS` 等）；其中身份头开关仅在 JSON 缺键时回退环境变量，必填身份则在建立会话时核验。
- **加载时序与统一绕过**：遇到休眠模式（sleep mode）、在线权重传输或 `--enable-eplb`（混合专家负载均衡）时直接绕过 RFork（已移除 Model Runner V1 旧 EPLB 字段）。未绕过时先建模型，为指定的 DeepSeek 多 token 预测草稿层（MTP）/ DSpark 恢复检查点（checkpoint）归属，并在适用的 Engram 外部记忆表主机内存卸载（CPU offload）路径加载宿主表；若草稿可直接复用目标权重则以 `shared_target` 提前返回。需传后处理布局（**processed layout**，即加载后拆分或重排得到的计算态张量）的模型先完成布局准备，再登记目的显存、绑定结构摘要并向 Planner 申请租约。
- **控制面与元数据端点**：Planner 提供 `/add_seed`、`/get_seed`（租约时长字段 `LEASE_TTL_SEC` 改为可选）、`/put_seed`、`/renew_seed_lease`，以及由 `rfork_seed_removal_supported` 控制的可选 `/remove_seed`（支持 `409` 排水状态）。seed HTTP 提供启动期带键探测的 `/health_check_with_key`（错 key 回 `400`），以及返回协议版本 `rfork_protocol_version=1` 与可选 NPU format 清单（manifest，待搬运张量的地址与形状目录）的 `/get_rfork_transfer_engine_info`（错 key 回 `404`）。
- **三类 Worker 端口与安全边界**：seed HTTP 按 `base + 2 × global_rank + slot` 计算端口（配置阶段拒绝越界基数，仅计算结果超 `65535` 或绑定撞 `EADDRINUSE` 时退回动态端口）。TransferEngine 远程过程调用（RPC）传 `port=0` 后调 `get_rpc_port()`，可选 `YR_TE_RPC_PORT_MIN` / `MAX` 须成对设置；昇腾高速互联数据面（HIXL）在指南中记录的底层默认基数为 `YR_TE_HIXL_BASE_PORT=22000`（[配置页](../concepts/rfork-config.md)的四类端口口径另计 Planner 与 API，并将 RPC/HIXL 归入传输引擎；运行期通信诊断另见 [CANN Runtime 与任务下发调优](../concepts/ascend-runtime-and-tuning.md)）。传输只搬 `numel × element_size` 连续字节，`seed_key` 会出现在日志与 URL 中，须留在信任边界内。

在社区 `v0.30.0`（`c09d3e20`）中，客户端仍拒绝缺少 `LEASE_TTL_SEC` 的 Planner 响应。该版本也尚未包含 `rfork_model_identity_headers`、`rfork_seed_removal_supported`、Engram 宿主表加载与 DSpark 归属恢复；完整四版本矩阵统一见 [RFork 总览对照源码与版本切片](../concepts/rfork.md#对照源码)。

## 旧官网每一节在本章哪里展开

| 官网小节 | 对应解释 | 核读后必须保留的边界 |
|---|---|---|
| Overview | [总览](../concepts/rfork.md)、[启动](../concepts/rfork-startup.md) | 目标相同，申请 seed 的先后顺序有差异 |
| Flowchart | 下节逐项读图、总览的[三条通道](../concepts/rfork.md#三条通道协调清单字节各走各的) | 图表示参与方与数据流，不能代替时序图 |
| Application Scenarios | 总览的扩容实例、[身份](../concepts/rfork-identity.md) | 拓扑敏感不等于沿用官网列出的全部 key 字段 |
| Usage / Prerequisites | [配置](../concepts/rfork-config.md) | Planner、数据系统、NPU 环境都要具备 |
| Configuration Fields | [配置](../concepts/rfork-config.md)的十三项设置表 | 官网五项表不是上游主线参数全集 |
| How RFork Matches Seeds | [身份](../concepts/rfork-identity.md)的配置指纹、结构摘要与分片键 | 分隔符式 key 与哈希式 key 不可混用 |
| Quantized Models | [布局](../concepts/rfork-layout.md)、[传输](../concepts/rfork-transfer.md) | 搬的是后处理后的可传状态，不能只看 checkpoint |
| Tested Models | 本页[模型表](#官方已测模型不等于当前主线已验收) | 官方记录与当前主线验收是两份证据 |
| Example Commands & Placeholders | [配置](../concepts/rfork-config.md)的启动命令和四类端口 | 先替换占位符；逻辑模型标识不等于文件路径或 API 模型名 |
| Note & Caveats | [配置](../concepts/rfork-config.md)的依赖与限制、[生命周期](../concepts/rfork-lifecycle.md) | 动态 EPLB、示例 Planner 能力和端口行为分别核实 |

## 官网原图：上方管调度，下方才搬权重

打开[官网 Flowchart 原图](https://docs.vllm.ai/projects/ascend/en/latest/user_guide/feature_guide/images/rfork_flowchart.jpg)时，可以从上往下读：顶端是 RFork Planner，左右分别是已有实例与新实例。每侧都画有 `vLLM-ascend`、YuanRong TransferEngine、多张 NPU 和网卡，底部由 Network 连接两侧。

读图的依据：官网这张图与社区仓库同路径的 `docs/source/user_guide/feature_guide/images/rfork_flowchart.jpg` 逐项对过，参与方、标签与箭头一致。这是目视对照，不是图片字节哈希比对。

| 图上的标记 | 怎样理解 | 回到上游主线代码查什么 |
|---|---|---|
| Planner 到两侧的细线 | 来源协调与登记，不是权重字节中转 | Planner client 的申请、释放、上报 |
| 左右同颜色的 weight | 对应分片的权重，从来源到接收端 | key 先筛选，manifest 再按名称和元数据验收 |
| NPU 0 / 1 / N | 多设备部署的示意 | 本地设备编号不能直接当成跨实例分片身份 |
| RoCE → NIC → Network → NIC | 图示的设备间网络传输通道 | 后端注册与 `batch_transfer_sync_read`，以及现场网络配置 |
| 右侧向上的箭头 | 接收端最终得到自己的本地权重 | 不表示两端长期共用同一块显存 |

图上写出来的两个词：**NIC** 是网络接口卡；**RoCE** 是在以太网上承载 RDMA 的协议族。图上没画、但读这条链路绕不开的另外两个：**RDMA** 是远程直接内存访问，让传输设备按已登记的内存范围搬数据；**HBM** 是加速器自带的高带宽内存，本页说“NPU 权重内存”就是指它，与 CPU 所在的主机内存相区分。四个词分别回答“哪种内存、什么传输机制、经过什么网络设备”，不是同义词——图上找不到 HBM 是正常的。

图省略了 Seed HTTP 的 manifest 请求、租约释放、注册回滚和默认加载。这些由[总览](../concepts/rfork.md)、[传输](../concepts/rfork-transfer.md)及生命周期图展开。上游 Python 代码向 TransferEngine 传入 `ascend` 类型、设备名和地址，**不能仅由这张图证明任何环境都完全绕过 CPU 暂存，也不能推导每张 NPU 必须独占一张 NIC**；物理链路和 native 实现需现场确认。

## 旧官网与上游主线有哪些排错差异？

下表对照早年旧官网（`baa023ad` 快照）与当前社区上游 `main`（`8d6180e2`）的实际行为，排查时不要再套用旧文规则：

| 主题 | 早期旧官网说明（`baa023ad`） | 当前上游 `main`（`8d6180e2`）实际行为与影响 |
|---|---|---|
| 借 seed 的时机 | 先申请，再构造模型 | 先建模型、恢复指定 DeepSeek MTP / DSpark 归属，并在适用 Engram CPU offload 路径加载宿主表（草稿可复用时以 `shared_target` 返回）。processed 路径先准备布局并同步，**再登记目的显存并绑定结构摘要**，最后申请租约。 |
| `seed_key` | 分隔符拼接模型、拓扑与角色字段，并给出 `rfork_seed_key_separator`（默认 `$`） | 用配置 fingerprint、张量结构摘要与分片/角色（`tp_rank`/`pp_rank`/`ep_rank`/`sharded_dp_rank`/`is_draft_model`）计算无分隔符 SHA256。`rfork_seed_key_separator` 属未知键，传入时打 warning 并忽略。 |
| seed HTTP 端口 | 概括为随机分配 | 配置期拒绝越界基数（`0` 表示动态），非零时按 `base + 2 × global_rank + slot` 计算，仅计算值超 `65535` 或绑定撞 `EADDRINUSE` 时退回 OS 动态端口。TransferEngine 传 `port=0` 后调 `get_rpc_port()` 读回独立 RPC 端口。 |
| 出错回退与配置校验 | 概括为出错后走默认 loader | 构造期严格字段非法或会话期缺必填身份均抛 `RForkConfigurationError` **直接中止**。仅可恢复异常（`ImportError`/`OSError`/`RuntimeError`/`ValueError`）在允许重试的阶段且通过清理安全门后，才进入回退。 |
| 传完后的发布与续租 | 概括为加载后启动 seed | 传完后台异步归还（默认 3 次快试后遇暂态错误转 ≥60 秒慢试），仅释放仍待处理时将 seed 发布记为延期（`DEFERRED`）。Planner 返回 `LEASE_TTL_SEC` 时周期调 `/renew_seed_lease` 续租，发布失败不影响推理。 |
| 成功日志 | 让人搜 `transfer weights starts` 与 `transfer weights time` | 完成行改为 `RFork weight transfer completed: tp_rank=…, weights=…, chunks=…, bytes=… GiB, elapsed=…s, throughput=… GiB/s`（TP0 为 INFO、其余 DEBUG）。另输出加载汇总 `source=transfer\|local\|fallback\|shared_target`。 |
| 依赖安装与绕过 | 指向 `openyuanrong-transfer-engine`、Caveats 写动态 EPLB | 实际导入 `yr.datasystem`，要求具备 `get_rpc_port`、`batch_register_memory_ex` 与 `finalize`。绕过条件收敛到 `safety.py:mutable_weights_bypass_reason`（sleep mode / 在线权重传输 / `--enable-eplb`）。 |

seed 心跳（`/add_seed`）与租约续期（`/renew_seed_lease`）是两套独立机制：启动时执行带键 HTTP 健康探测，运行期心跳线程检查本地服务线程存活并刷新 Planner 中的 seed 存活记录，但不续租。若 Planner 不返回 `LEASE_TTL_SEC`，客户端不启动续租线程，现场应按元数据获取、传输与归还耗时配置租约 TTL。

历史备注：上游 `vllm-ascend@8d6180e2` 的 `rfork.md`（PR `#20876`、`#21333`、`#21707`）已补全配置回退、控制面端点表、投机解码与排障章节。安装命令与包名仍应通过[配置页](../concepts/rfork-config.md)的只读脚本，在真实 Worker Python 环境中核验实际模块与 API。

## 量化一节的派生权重不是 KV Cache

官网量化一节提到的 `W_UV` / `W_UK_T` 虽带 K、V，但它们是**权重**，不是随请求增长的 [KV Cache](../concepts/kv-cache.md)。在多头潜在注意力（[MLA](../concepts/mla.md)）里，缓存存压缩低秩向量（及按模型配置可选的旋转位置编码 RoPE Key 段），计算时用一块叫 `kv_b_proj` 的矩阵把低秩向量投影回各头的 Key（不含 RoPE 部分）和 Value。

上游稀疏融合注意力（SFA，[稀疏注意力](../concepts/sparse-attention.md)的一种）在加载后把 `kv_b_proj` 按 Key、Value 两段拆开并重排为连续张量，再调用 `replace_parameter` 写入 `W_UK_T`（转置后的 Key 上投影）与 `W_UV`（Value 上投影）。`replace_parameter` 仅在既有参数与新张量的形状、步长、数据类型（dtype）和设备完全匹配时走 `copy_` 原地更新，否则走重新绑定路径；未启用强化学习（RL）权重更新时随后释放原 `kv_b_proj`，而原生预处理路径还可能把 `W_UK_T` 进一步转为昇腾分形排布格式（NZ）。

这解释了为什么 RFork 不能只搬原 checkpoint 的 Parameters：模型真正参与计算的状态已经换了位置与形状。`contiguous` 表示张量按当前维度顺序连续存储；转置通常先改视图，随后生成连续数据可能另占 storage。RFork 的 processed collector 必须覆盖最终属性及 `impl`，并保活实际注册的 storage，详见[布局](../concepts/rfork-layout.md)和[传输](../concepts/rfork-transfer.md)。

## 官方已测模型不等于当前主线已验收

| 官网模型记录 | 精度 | 官网硬件 |
|---|---|---|
| Qwen2.5-7B | BF16 | A2 |
| Qwen3-32B | BF16 | A2 |
| Qwen3-235B-A22B | BF16 | A2 |
| DeepSeek-V4-Flash-W8A8-MTP | W8A8 | A2 |
| GLM5-W4A8 | W4A8 | A2 |
| Kimi2.5-W4A8 | W4A8 | A2 |

这是旧指南报告的测试覆盖，固定在 `baa023ad` 的模型表，并非本轮复现，也不是当前 `latest` 的逐型号支持表。**BF16** 是 bfloat16 浮点格式；**W8A8 / W4A8** 分别表示权重 8/4 bit、激活 8 bit 的量化方案名称，不代表每个张量位宽相同（系数见[量化](../concepts/quantization.md)）。模型名里的 **MTP** 指模型自带的草稿层，用来做[投机解码](../concepts/speculative-decoding.md)。

放到我们的部署上：社区上游 `vllm-ascend@8d6180e2` 已在 `vllm_ascend/models/glm5next/` 下包含 GLM-5.3-Flash 实现（`Glm5NextForCausalLM`、`Glm5NextForConditionalGeneration` 与 `Glm5NextMTP`）。上游同时提供 `GLM5.3-Flash.md` 部署教程，但该教程与早期 `0576b647` 教程命令均未启用 RFork。

上游 RFork 官方指南按传输契约泛称覆盖 DeepSeek / Qwen / GLM 家族，尚未列出专用的 GLM-5.3-Flash RFork 配方或实测结果。指南同时提示 `Glm5NextMTP` 暂未纳入自动 checkpoint 归属恢复，草稿复用须在目标硬件上单独验收 `source=transfer`、输出精度与接受率。早期旧表也只有 `GLM5-W4A8`，没有 GLM-5.3-Flash W8A8；每张卡借多少、能否受益见总览的[同构多机扩容推演](../concepts/rfork.md#同构多机扩容时主模型与草稿各读多少)。

迁到上游 `main` 部署时，还要记录模型 revision、并行配置、两端代码、YuanRong / CANN / torch_npu 版本，再验证实际 seed 命中、输出与默认加载一致、故障回退和资源清理。不能把模型名称出现在表里当作任意卡型、任意量化实现或任意 batching 参数都兼容。

## 改代码后要隔离旧 seed，不能只看 key 仍然相同

官网提醒更新代码后处理旧实例和 Planner 中的旧元数据，并使用新的部署策略名。当前上游 `main` 的配置指纹与结构摘要同样不含 RFork Git commit 或逐字节权重校验和，因此“代码改了但 `seed_key` 没变”仍然可能出现。

操作依据见[维护页](../concepts/rfork-maintenance.md)：保留旧事故对应提交，为新版本使用独立 `model_deploy_strategy_name`，确认旧来源退出新版本的候选集合，再按现场窗口安排实例与 Planner 的切换。示例 Planner 重启会丢失内存账本，**不应在仍有活动传输时把清空账本当成释放内存的证明**。

## 这轮证据能证明到哪里

社区上游 `main@8d6180e2`、`v0.30.0@c09d3e20` 与旧快照 `baa023ad` 的官方指南、原图及对应源码均已阅读对照；文档概括若与函数实现有出入，以实际运行提交的源码为准。

本机缺少 NPU 和配套运行依赖，没有真实集群传输结果。下面几项只能到现场取证，验收做法见[配置页](../concepts/rfork-config.md)：

- 待核：Ex 注册实际覆盖的内存范围——缺 YuanRong native 实现或真机登记记录。
- 待核：native finalize 遇到还在读的对端时怎么处理——缺 native 契约说明或真机复现。
- 待核：量化模型、Engram 宿主表和 MTP/DSpark 草稿传过去以后输出是否与默认加载一致、能省多少启动时间——缺真机对比运行。
- `latest` 会继续变化；复用本文时应核对实际指南提交。本文分别对照 `8d6180e2`、`c09d3e20` 与 `baa023ad`，不据移动网址自动扩大适用范围。

## 对照源码

- 官网在线入口（含 Flowchart 原图与隔离旧 seed 说明）：[latest 指南](https://docs.vllm.ai/projects/ascend/en/latest/user_guide/feature_guide/rfork.html)与 [v0.30.0 线上指南](https://docs.vllm.ai/projects/ascend/en/v0.30.0/user_guide/feature_guide/rfork.html)。[S1]
- 社区上游 `main` 指南原文：`vllm-ascend@8d6180e2` 的 `rfork.md#L1-L561`（含 PR `#20876`、`#21333`、`#21707` 补齐的配置、端点与 `Glm5NextMTP` 边界）。[S15]
- 历史指南对照与上游快照：`vllm-ascend@c09d3e20` 的 `rfork.md#L1-L239`（`v0.30.0`）与 `vllm-ascend@baa023ad` 的 `rfork.md#L1-L155`（旧模型表归档）。[S16][S17]
- 核心实现源码锚点（`vllm-ascend@8d6180e2` 与 `c09d3e20`）：
  - 构造期校验、启动顺序、绕过条件与回退安全门：`rfork_loader.py#L641-L957`、`#L729-L774`、`safety.py#L9-L21`（`v0.30.0` 对照见来源 19）。[C2][C10][C11][C19]
  - 配置指纹、结构摘要与 13 项客户端配置：`identity.py#L229-L349`、`config.py#L11-L192`。[C3][C4]
  - 双槽端口、延期发布、存活心跳、可选续租与 `/remove_seed`：`session.py#L490-L685`、`planner_client.py#L137-L391`、`seed_server.py#L128-L198`（`v0.30.0` 必填 TTL 对照见来源 20、21）。[C8][C9][C18][C20][C21][C22][C23]
  - TransferEngine 接口（`get_rpc_port`、`batch_register_memory_ex`、`finalize`、完成日志）与混合设备拒绝分支：`transfer_backend.py#L227-L273`、`#L368-L375`、`#L491-L551`、`#L641-L694`、`#L807-L876`。[C5][C6][C7][C12][C13]
  - SFA 派生权重（`W_UV` / `W_UK_T`、`replace_parameter`、RL 保留与 NZ 转换）：`vllm_ascend/attention/sfa_v1.py#L990-L1015`。[C14]
  - 无法仅凭架构图断言完全绕过 CPU 暂存或每卡独占 NIC，须以现场物理链路与 native 实测为准。[I]
