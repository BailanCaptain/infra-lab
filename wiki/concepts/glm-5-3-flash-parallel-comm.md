---
id: glm-5-3-flash-parallel-comm
title: GLM-5.3-Flash 分册四：双机 TP8/DP2/EP16 组网、通信账与并行耦合
type: concept
origin: direct
summary: >-
  解剖双机 16 卡 GLM-5.3-Flash 的多卡通信与并行耦合全账本，涵盖三大 HCCL 通信域、218 个同步边界、TP8/DP2/EP16 协同、128 门槛 MC2 切换、EPLB 冗余账及 SP/PP/DCP/KVPP 约束。
aliases:
  - GLM 双机并行与通信
  - GLM TP8 DP2 EP16
  - GLM 218 通信边界
  - GLM MC2 与 AllGather
  - GLM 并行耦合
chapters:
  - '09'
order: 140
sources:
  - 'https://github.com/vllm-project/vllm-ascend/blob/0576b6471c7a35707920a665352391d33c77451c/docs/source/tutorials/models/GLM5.3-Flash.md'
  - 'vllm@0fc695fc:vllm/distributed/parallel_state.py#L1535-L1560'
  - 'vllm@0fc695fc:vllm/v1/engine/core.py#L1869-L1945'
  - 'vllm-ascend@db701c1f:vllm_ascend/distributed/parallel_state.py#L1-L160'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/fused_moe/moe_comm_method.py#L1-L180'
  - 'vllm-ascend@db701c1f:vllm_ascend/ascend_config.py#L78-L256'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L1880-L2105'
  - 'vllm-ascend@db701c1f:vllm_ascend/platform.py#L805-L920'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/parallel_state.py#L88-L139'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L407-L459'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1465-L1535'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1278-L1302'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L865-L888'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L76-L117'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/indexer_kpool.py#L812-L824'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: collective-communication
    kind: variant-of
    note: 本分册承接 GLM 双机 218 个同步边界、均衡 ring 发送量与场景 M 的 Reduce-Scatter 载荷口径
  - to: cann-hccl
    kind: variant-of
    note: 本分册承接双机 16 卡 TP8/DP2/EP16 三类通信域成员及 HCCS/RoCE 分工
  - to: hccl-buffer
    kind: variant-of
    note: 本分册承接双机 650 M 跨卡通信组配置、DP 50 M 下限与 HCCL_BUFFSIZE=1024 预算核算
  - to: tensor-parallel
    kind: variant-of
    note: 本分册承接 GLM TP8 134 次通信账、KDA/MLA 切分差异、场景 M 4.20 GiB 及 TP4/TP8/TP16 对比
  - to: data-parallel
    kind: variant-of
    note: 本分册承接双机 DP2 跨机步宽对齐、32 步停机检查与变体 M′ 空闲陪跑机制
  - to: dp-request-routing
    kind: variant-of
    note: 本分册承接单前端 waiting×4+running 路由、场景 M 落点与 6048 vs 6028 共同步宽对照
  - to: balance-scheduling
    kind: variant-of
    note: 本分册承接双机 Gloo 互报闸门上限 32 在场景 M（max=12）下不落闸的边界推演
  - to: expert-parallel
    kind: variant-of
    note: 本分册承接 EP16 每卡 18 专家、MC2 128 门槛与场景 M 55.1 MiB → 6.09 GiB 113 倍载荷跃升
  - to: moe-comm-dispatch
    kind: variant-of
    note: 本分册承接历史双机 16 卡固定 128 门槛与场景 M 的 MC2/AllGather 113 倍载荷跃升账本
  - to: large-scale-ep
    kind: variant-of
    note: 本分册承接 EP16 跨机第一档（内置单前端+headless）与外置 72 服务 wide-EP 的差异对照
  - to: eplb
    kind: variant-of
    note: 本分册承接双机 EP16 静态 18 专家摆法与开启 16 冗余副本 1,488 MiB 显存推演
  - to: sequence-parallel
    kind: variant-of
    note: 本分册承接 GLM 三路 SP 开关默认关闭及开启后 R1 4→8 行补齐与四流残差行切推演
  - to: fine-grained-tp
    kind: variant-of
    note: 本分册承接大 TP8 小 DP2 反例下强切细粒度 TP 令 lm_head 从 151.25 涨至 605 MiB 的退化推演
  - to: pipeline-parallel
    kind: variant-of
    note: 本分册承接 GLM 45 层改切 PP=2（23+22 层）时 mHC 四流 32 KiB/token 段间交接推演
  - to: context-parallel
    kind: variant-of
    note: 本分册承接稀疏 MLA DCP=8 292.5 MiB 量级示意与 KDA/KPool/混合协调器三道门槛
  - to: kvpp
    kind: variant-of
    note: 本分册承接混合架构无法开 KVPP 的校验边界及单层 MLA 2.50 GiB 广播体量推演
  - to: hardware-devices
    kind: variant-of
    note: 本分册承接双机 16 卡 GLM-5.3-Flash 的 91 次机内 TP 归约、跨机 EP16 派发与 20 角色启动账
  - to: glm-5-3-flash-two-node
    kind: builds-on
    note: 沿用 16 张卡分组与双机启动前提，汇总所有分布式通信与并行扩展推演
  - to: dynamic-chunked-pp
    kind: variant-of
    note: 本分册承接双机 16 卡混合注意力下固定 PP=1 拒启以及改切 PP=2 时的 4,480..8,144 块长区间与非 1:3:5:7 推演
  - to: one-request
    kind: builds-on
    note: 承接单请求主线第 4 站，展开 218 次通信边界、128 门槛 MC2 切换与 EP16 跨卡拓扑
  - to: concurrent-requests
    kind: builds-on
    note: 承接多请求场景 M 的跨 DP 对齐、128 门槛切换 AllGather（55.1 MiB → 6.09 GiB）与 EPLB 负载均衡推导
contradicts: []
updated: '2026-12-29'
---

仅路由专家就高达 `290.25 GiB`（含第 `45` 层 MTP）的 INT8 权重单卡装不下，双机 `16` 张 Atlas 800 A2 因此叠用了 `TP8 / DP2 / EP16`。本分册沿用例外 B 历史绑定案例（`vllm@0fc695fc` + `vllm-ascend@db701c1f`，默认关闭序列并行 SP、平衡调度与 EPLB，部署前提见[我们的部署](glm-5-3-flash-two-node.md#部署前提)），集中核算三大通信域、载荷切换公式与高阶并行耦合边界。

## 双机 16 卡通信域、218 个同步边界与 HCCL 缓冲账

**三大设备通信域与 Gloo 控制通道。** 冷启动建组阶段（全站总览记作 `A0`），两台机器 `16` 张卡（`node0` 为全局 `rank 0–7`，`node1` 为 `rank 8–15`）经昇腾集合通信库 **HCCL**（Huawei Collective Communication Library，驱动卡间高速互联 HCCS 与跨机以太网远程直接内存访问 RoCE）建立三类跨卡设备通信组：

- **机内 TP8 组**（`{0…7}` 与 `{8…15}`）：各自留在单机内，通过 HCCS 合算词表、注意力与前馈矩阵；
- **跨机 DP2 设备组**（`{0,8}、{1,9}、…、{7,15}` 共 `8` 对同号卡）：跨机走 RoCE 负责大批次 MoE 的 All-Gather / Reduce-Scatter；引擎间判断“全局是否还有未完请求/是否暂停”的两个 `int32`（`8 B`）控制同步默认走宿主机 CPU 的 **Gloo** 通道，不占 HCCL 载荷；
- **全集群 EP16 组与 MC2 组**（`{0…15}`）：跨全部 `16` 张卡协作完成 `288` 个路由专家的派发与回收。

在 SP 关闭的默认基线下，单次主干前向（词嵌入 + `45` 层 + `lm_head`）固定包含 **`218` 个设备通信调用边界**：`R1` 走 MC2 时为 `91` 次 TP All-Reduce + `42` 次 TP finalize All-Gather + `1` 次词表 All-Gather（共 `134` 次 TP）加 `42` 层各一次 EP dispatch/combine（`84` 次 EP）；大批次走 AllGather 路径时，每层 MoE 换为 `2` 次 DP All-Gather + `1` 次 DP Reduce-Scatter + `1` 次 TP All-Reduce，全主干仍恰好为 **`218` 个调用边界**。对 R1 单次 `32,768 B` 的 TP8 All-Reduce，代入均衡环（ring）模型估算每卡有效收发各 `57,344 B`（全组 `458,752 B`）：

```wiki-diagram
file: collective-communication-flow
```

**HCCL 逐组缓冲配置与 `HCCL_BUFFSIZE=1024`。** 启动建组时，源码按组名写入逐组缓冲配置值：`world`、`tp`、`ep` 各 `200 M`（`1 M = 1024² B`），`dp` 设备组（负责大批次 MoE 的跨机 All-Gather 隐藏向量与路由分数载荷；引擎间控制元数据则走宿主机 CPU Gloo）由公式 $\max(\lceil(\text{dp}+1)\times 4 / 1024^2\rceil, 50)$ 取下限 **`50 M`**（下限配置值不等于单步流量），`pp / dcp / pcp`（流水线并行、解码上下文并行 DCP、预填充上下文并行 PCP）三个单成员组各写 `200 M`；唯有 **`mc2` 组刻意留空逐组字段**，直接听从环境变量 `HCCL_BUFFSIZE` 以免与算子 tiling 窗口冲突。跨卡四组配置值之和 `200 + 200 + 200 + 50 = 650 M` 按每 KV 块 `7.969 MiB` 折合约 `82` 块（`52,480` token，约占 `3,855` 块池 `2.1%`，仅为单位直觉参考，实际占用取决于底层组复用与收发双份口径）。官方教程显式导出 **`HCCL_BUFFSIZE=1024`**（按 CANN 收发各一份口径对应单域双向 `2 GiB` 预算；注意部分文档中出现的 `HCCL_BUFFSIZE_EP` 在全仓无读取逻辑）：

```wiki-diagram
file: hccl-buffer-fig-domain-ledger
```

## 机内 TP8 与 DP2 协同：KDA 与稀疏 MLA 切分差异、场景 M 与空闲陪跑

**TP8 在异构层上的切分分化与 R1 通信账。** 机内 `TP8` 把「先列切、本地激活、再行切并 All-Reduce」用于注意力头投影、前 `3` 层稠密 MLP（每层 INT8 主体 `18 MiB/卡`）与共享专家（每层 `3 MiB/卡`）；词表入口 `embed_tokens` 与出口 `lm_head`（各 `151.25 MiB/卡`）则按词表行切分，分别经 All-Reduce 汇总查表结果与 All-Gather 拼回完整 logits；四流 mHC 混合全部在卡内重复计算，每次 TP 归约仅搬单条 `[T, 4096]`。两类注意力状态分流显著：**34 层 KDA 状态跟着 `64 → 8` 个头切分**（低秩门控第一段逐卡复制），而 **11+1 层稀疏 MLA 的 `512` 维潜向量与索引器在 8 卡间整份复制**，TP8 无法摊薄 MLA 缓存。

R1 主干一次前向的 `134` 次 TP 操作逻辑载荷在 prefill 为 **`3.21 MiB`**、decode（`lm_head` 从 `1` 行增至 `4` 行）为 **`3.32 MiB`**；换到场景 M（DP0 有 `12` 条 decode 混入 `6,000` token 新请求共 `6,048` 行，切入 AllGather 路径）后，TP 次数变为 `92` 次但 DP0 每卡 TP 载荷暴涨至 **`4.20 GiB`**（`91 × 47.25 MiB + 1.81 MiB`）；去掉长 prefill 回到纯 decode（对齐宽 `64`）则降至单次 hidden 归约 `512 KiB`、finalize 分片 `64 KiB`：

```wiki-diagram
file: tensor-parallel-forward
```

固定 `16` 卡与 `EP16` 比较 `TP4 / TP8 / TP16` 可看出 TP8 的物理最优性：路由专家（`18,576 MiB ≈ 18.14 GiB`）与逐卡复制项（`727.5 MiB ≈ 0.71 GiB`）纹丝不动，只有 `1,774.5 MiB` 可切分权重随 TP 缩放，三档语言权重子账分别为 **`22.32 / 20.58 / 19.72 GiB`**——选 `TP8` 既压低了可切分权重，又把 `91` 次逐层 All-Reduce 严严实实留在单机 HCCS 内部，避免 `TP16` 把每层归约拖上跨机 RoCE：

```wiki-diagram
file: tp-fig-memory-scale-16card
```

**DP2 路由、步宽对齐与空闲陪跑。** `node0` 运行唯一 `API server`、`DPCoordinator` 与 `DP0 EngineCore`，`node1` 以 `--headless` 仅跑 `DP1 EngineCore`，构成内置单前端分派（历史 `0fc695fc` 按 `waiting × 4 + running` 打分，平分优先 `DP0`，默认每 `32` 步全局同步停机检查）。因路由专家按 `EP16` 分布在两台机器（`node0` 持 `E0–E143`、`node1` 持 `E144–E287`），**任何一台机器都不是完整模型副本**：每步前 `8` 个跨机 DP 组先对齐至共同步宽 $W_{\text{step}} = \max(W_{\text{DP0}}, W_{\text{DP1}})$，无请求的空闲组（变体 M′）必须用起点 `4` 行的 `dummy batch` 陪跑（甚至被对侧长 prefill 拉宽至 `6,048` 行退回 eager），替对侧算出远端专家结果后丢弃假词自身输出：

```wiki-diagram
file: data-parallel-loop
```

再顺着控制面看请求与负载计数如何在 `node0` 的单前端、`DPCoordinator` 与两组引擎之间来回流转（默认 `100 ms` 轮询推送造成瞬时路由滞后）：

```wiki-diagram
file: dp-request-routing-flow
```

场景 M 中新来 `6,000` token 请求 `N` 若按默认 `12 vs 7` 分数落在 `DP1`，当步共同步宽为 `6,028`（落 `DP0` 为 `6,048`，仅差 `20` 行），下一步纯 decode 同为 `64`；真正改变的是后续每步历史读取与 `32` 条/组配额。若打开 `Balance Scheduling`（默认关闭，经 CPU Gloo 互报 `running` 数），其闸门仅在某组顶满 `32` 条时落闸——场景 M 的 $\max(12, 7) = 12 < 32$ 根本不会触发落闸，管不到跨组步宽对齐浪费。

## 跨机 EP16 专家分置：MC2 与 AllGather 选路、场景 M 整批账与 EPLB

**EP16 专家静态分置与单机 EP8 退化根因。** `EP16` 将每层 `288` 个路由专家按连续编号均摊到全部 `16` 张卡（`rank r` 持 `E(18r) … E(18r+17)`，每卡 `18` 个，每个完整专家 INT8 权重 `24 MiB`，单层 `432 MiB/卡`，主干 `42` 层 `17.72 GiB/卡` 加 MTP `432 MiB/卡`）；`node0` 持 `E0–E143`，`node1` 持 `E144–E287`。为何非用两台机器不可？在 Atlas A2 上，MoE 触发通算协同快路径 **MC2**（把 dispatch、专家计算与 combine 流水重叠）须同时满足三道门槛：**每卡专家数 $\le 24$、EP 规模 $\ge 16$、两组对齐后的最大步宽 $\le 128$**。单机 EP8 每卡放 `36` 个专家且 EP 仅 `8`，两条规模门全不满足，被迫永远跌入 AllGather 路径，且按语言权重子账可分配 KV 块数仅双机的约 `1/2.5`：

```wiki-diagram
file: expert-parallel-assign
```

**MC2 vs AllGather：4 次通信与场景 M 113 倍载荷跃升。** 在两台机器 `16` 张卡上，当两组最大步宽 $\le 128$（如 R1 `4` 行或场景 M 纯 decode 对齐 `64` 行）走 **MC2**：prepare 将本组行按 TP8 切分（R1 `4` 行补位至 `8` 行，每卡分得 `[1, 4096]`）、EP16 dispatch 仅发送被选中专家的 INT8 hidden + FP32 scale（`4,100 B/对`）、各卡用 **grouped matmul**（按专家分组并行矩阵乘）算完本地 `18` 专家后 EP16 combine 返回 BF16（`8,192 B/对`）、再经 TP8 finalize All-Gather 拼回 `[8, 4096]` 并裁去尾部 `4` 行补位恢复 `[4, 4096]`，最后由共享专家（每卡每层 `3 MiB`）在完整 `[4, 4096]` 上单独做一次 TP8 All-Reduce 后与路由输出卡内相加：

```wiki-diagram
file: ep-fig-output-reassembly
```

一旦混入长 prefill 越过 `128` 门槛（如场景 M 达 `6,048` 行），两组同步切入 **AllGather 路径**：两台同号卡经 DP2 All-Gather 交换完整 BF16 hidden（`47.25 MiB`）与 FP32 router 分数（`6.64 MiB`）得全局 `12,096` 行、各卡本地筛出命中自己 `18` 专家的行算完后经 DP2 Reduce-Scatter 合齐并按组切回 `6,048` 行、加上共享专家部分和一起做最终 TP8 All-Reduce：

```wiki-diagram
file: expert-parallel
```

两路每层 MoE 均为 `4` 次集合通信，但主干 `42` 层的单卡每步逻辑载荷从纯 decode 的 **`<= 55.1 MiB`**（EP 交换 `<= 31.5 MiB`）跃升至场景 M 的 **`6.09 GiB`**（跨机 DP 交换 `4.15 GiB`，且全量输入 `[12096, 4096]` 单层即占 `94.5 MiB/卡` 缓冲），比值约 **`113` 倍**；按同口径计，理想均分下每卡专家计算行数在有效 token 口径下从 `38` 行（`76 × 8 ÷ 16`）升至 `3,038` 行（`6,076 × 8 ÷ 16`），在含补位总行数口径下则从 `64` 行（`128 × 8 ÷ 16`）升至 `6,048` 行（`12,096 × 8 ÷ 16`）：

$$\frac{\text{Bytes}_{\text{AllGather, layer}}}{\text{Bytes}_{\text{MC2, layer}}} = \frac{3 \times 49{,}545{,}216 + 6{,}967{,}296}{1{,}376{,}512} = \frac{155{,}602{,}944}{1{,}376{,}512} \approx 113$$

```wiki-diagram
file: expert-parallel-split
```

与外置 `4P4D`（`72` 个独立 HTTP 服务 + 外部 proxy）的大规模 EP 相比，本案例虽已跨机 `EP16`，但入口仍停在单前端 + `headless` 的内置分派且未做 PD 分离。**EPLB（动态专家负载均衡）**在默认配方中关闭；若强行在 `43` 层 MoE（含 MTP）上开启，因 `288 + 冗余数` 须被 `16` 整除，最少配 `16` 个副本位（每卡每层新增 `1` 槽共 `19` 槽），静态估算每卡须从 KV 预算让出 **`1,488 MiB ≈ 1.45 GiB`**（`43 × 24 = 1,032 MiB` 副本常驻 + `19 × 24 = 456 MiB` 接收缓冲；仅换位不加副本占 `432 MiB` 接收区，且新版本文档注明 A2 不支持冗余副本），默认统计周期为 `600 + 50 + 43 = 693` 计数。

## 高阶并行耦合边界：SP、细粒度 TP、PP 段间交接与 DCP 与 KVPP

将五项高阶并行技术套到双机 `GLM-5.3-Flash` 上做源码静态推演，能清晰划出各自生效与退化边界：

1. **序列并行（SP / FlashComm1）**：双机配方中 `FlashComm1`、图编译 SP 与上游 `use_sequence_parallel_moe` 三路开关均关。若打开，R1 的 `4` 行按 TP8 补齐至 `8` 行（每卡 `1` 行，一半为空行），共享专家由 TP8 切片变为每卡整份权重；mHC 四流残差及 `post`/`comb` 系数按 token 行切分但 `4` 条流维仍完整（每 token 缓冲 `32 KiB`，为单流 `8 KiB` 的 `4` 倍），且非 MoE 融合「矩阵乘+ReduceScatter」不适用。
2. **大 TP8 小 DP2 反例下的细粒度 TP**：细粒度 TP 沿 DP 方向重新组队并**替换**原 TP 组。在 `TP8 + DP2` 上，组大小只能取 `1` 或 `2` 且必然跨机 `{i, i+8}`：强切 `lm_head` 组大小 `2` 会令每卡权重从 `151.25 MiB` 反涨至 **`605 MiB`**（稠密 MLP `3` 层从 `54` 涨至 `216 MiB`），且单步打分按固定 `128` 行跨机 All-to-All 传 **`18.9 MiB/卡`**；其余三项（`oproj` 要求 `TP=1` 且 D 节点、`embedding` 绑重算调度器、`olora` 仅属 DeepSeek 压缩后端）均直接拒启：

```wiki-diagram
file: fine-grained-tp-fig-oproj-and-glm
```

3. **流水线并行（PP=2）与动态分块（CPP）**：历史双机镜像固定 `PP=1`（故直接开 CPP 报 `ValueError`）。`glm5_next.py` 声明 `SupportsPP`，若将 `45` 层强切 `PP=2` 得 `[0, 23)` 与 `[23, 45)`（前 `3` 层稠密 + 后 `42` 层异构致两段并不匀称，且 `16` 卡下 `PP2 × TP8` 令 DP 由 `2` 降至 `1`），段间交接因 mHC 四流残差且 `residual=None` 仅随元数据传，每 token 跨段传输 **`32 KiB`**（R1 `4` 行 `128 KiB`）；叠加 CPP 时因逻辑块 `640` 令 `min_chunk = 4096` 向上凑整到 `4,480`，在 `12` 条 decode 占 `48` 格后可调区间缩窄为 `[4,480, 8,144]`，且混合层耗时不服从稠密 `1:3:5:7` 比例：

```wiki-diagram
file: pipeline-parallel
```

4. **上下文并行（PCP / DCP，预填充/解码上下文并行）**：稀疏 MLA 在 TP8 间逐卡复制 `13,056 B/tok`（满长 `1.619 GiB`）；按「主 KV 切 `8` 份（`128 B`）+ 索引复制（`64 B`）」量级示意，`DCP=8` 可把 `12` 层满长压缩至 **`292.5 MiB/卡`**。但历史镜像撞上三道门：① KDA prefill 遇 `PCP > 1` 抛 `NotImplementedError`；② KPool 后端绕过普通 SFA 的 DCP builder 且 `return_lse=False`（不返回 **LSE**，即跨卡分段合并所需的 Softmax 分母对数和；`v0.34.0/main` 放开 PCP 但仍拒 DCP）；③ 开启前缀缓存的混合协调器强制 `PCP=DCP=1`。
5. **KVPP（跨卡分片逐层广播的 KV 流水线并行）边界**：KVPP 要求全模型单一 `FullAttentionSpec` 且不支持全图 Decode 回放，启动直接报 `KVPP currently supports only non-hybrid MLA models.` 拒绝 GLM。即便按 `11` 层主干 MLA + `1` 层 MTP 静态推演，最满 `3` 张卡（`2` 常驻 + `1` MTP + `2` 暂存）每 token 从 `13,056 B` 降至 `5,440 B`，但按 `3,855` 块计单层广播体量高达 **`2.50 GiB`**（每卡每步收 `9–10` 层达 **`22.5–25 GiB`**，与本步 token 数无关）。

**`v0.34.0` 的通信选择先看执行条件。** MRV2 下未启用 EP 或 EP 组只有一张卡时，MoE 走 AllGather。多卡 EP 同开 LoRA 时，`select_moe_comm_method` 先选 All-to-All，再往后的硬件策略才需要结合步宽和 MC2 容量判断。开启序列并行时，配置会关闭与之互斥的量化 All-Reduce。

细粒度 TP 的输出、词表头、嵌入、MLP、共享专家、QKV 输入和门投影七个分片数默认都是 `1`。其中 `qkv_iproj_tensor_parallel_size > 1` 要求 PD 解码端、`TP = PCP = PP = 1`，且分片数整除 KDA 头数。它沿 DP 方向分投影，不能直接叠加在历史 TP8 上。历史 CPP 参数也已移除，现役入口见[动态分块预填充](dynamic-chunked-pp.md)。

## 生产边界与防坑速查表

调整双机 `TP8/DP2/EP16` 组网或叠加 SP/细粒度 TP/PP/DCP/KVPP 等高阶并行特性前，务必逐项对照下表门禁（跨实例 PD 分离与分级卸载约束见[分册五](glm-5-3-flash-pd-and-offload.md)）：

| 场景 / 常见坑点 | 历史绑定基线（`db701c1f`） | `v0.34.0` 社区演进 | 工程处置要点 |
| --- | --- | --- | --- |
| **跨节点 RoCE 下同时开 `PP > 1` 与 `DP > 1`** | `MoeDistributeDispatch` 不支持且无 Python 启动拦截 | 延续该硬件/算子限制，需检查运行期集合通信能否配对 | 跨机 RoCE 跑 MoE 务必固定 `PP=1` 或 `DP=1` |
| **误以为每台机器是完整模型副本或单机 EP8 能用 MC2** | EP16 两机各持一半专家；单机 EP8 每卡 `36 > 24` 专家失去 MC2 | `select_moe_comm_method` 按硬件策略选择通信方式，A2 仍要求专家密度与 EP 规模 | 双机任一空闲组必走 `dummy batch` 陪跑，切勿强行单机 1P1D 硬拆 |
| **混淆 `HCCL_BUFFSIZE` 与逐组 `hccl_buffer_size` 或误用 `HCCL_BUFFSIZE_EP`** | `world/tp/ep=200M`、`dp=50M`、`mc2` 留空走 `HCCL_BUFFSIZE=1024`（双向 `2 GiB`）；`HCCL_BUFFSIZE_EP` 全仓无读取 | 新增 `sleep_lifecycle_anchor=1M`、`edp/etp=200M` | 调 MC2 窗口改 `HCCL_BUFFSIZE`，实际显存看 profiling 非 torch 增量 |
| **在 `TP8 + DP2` 上强开细粒度 TP 或在混合模型上强开 KVPP/DCP** | 细粒度 TP2 反而使 `lm_head` 权重增至 `4×` 并跨机通信；KDA/KPool 拒 CP | `v0.34.0/main` 放开 GLM PCP，但 DCP 与混合 KVPP 仍显式拒启 | 细粒度 TP 仅用于 `TP=1` 纯 DP 解码节点；混合模型暂禁 DCP/KVPP |

## 对照源码

本分册正文通信次数、载荷与并行耦合推演严格钉住例外 B 历史双机案例（`vllm@0fc695fc` + `vllm-ascend@db701c1f` + 官方双机教程 `0576b647`）[S1]：

- **通信组、缓冲与 DP 同步**：并行组划分与 DP 元数据/全局 `32` 步停机检查见 `vllm@0fc695fc` `parallel_state.py` 与 `core.py`[C2][C3]；昇腾 HCCL 逐组缓冲分派（`200M / 50M / mc2=None`）与扩展组见 `vllm_ascend/distributed/parallel_state.py`[C4]。
- **MoE 选路、并行配置与 GLM 耦合点**：A2 `MC2`（`<=24` 专家、`EP>=16`、`<=128` 步宽）与 `AllGather` 选路见 `moe_comm_method.py`[C5]；`BalanceScheduling`、细粒度 TP、SP（`enable_sp`）与 `profiling_chunk_config` 校验见 `ascend_config.py` 与 `platform.py`[C6][C8]；`SupportsPP` 分段、KDA/MLA 切分与 mHC 四流残差见 `glm5_next.py`[C7]。
- **`v0.34.0`** 的 `etp`、`edp` 建组及 `select_moe_comm_method` 见 [C9][C10]。七个分片字段、QKV 守卫与 MRV2 的 STAIR 配置见 [C11][C12]。SP 与量化归约、KVPP 与混合模型、KPool 与 DCP 的互斥条件分别见来源 13–15。
- **推导与待核边界**：`218` 边界、`3.21 / 3.32 MiB`、`4.20 GiB`、`55.1 MiB → 6.09 GiB`（`113×`）、`22.32 / 20.58 / 19.72 GiB` TP 档位、`1,488 MiB` EPLB、`605 MiB` 细粒度反例、`32 KiB/tok` PP 交接、`292.5 MiB` DCP 量级与 `2.50 GiB/层` KVPP 广播均为源码与配置静态推算[D]；`R1` 与场景 `M` 为教学设定[A]。待核：双机 A2 上 HCCS/RoCE 实际链路收发字节、热点专家真实峰均比、EPLB 搬运与 `BalanceScheduling` 落闸实测收益尚缺现场设备 trace[I]。
