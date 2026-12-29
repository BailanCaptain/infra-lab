---
id: large-scale-ep
title: 大规模 EP：请求路由、专家域与跨机通信
type: feature
legacyAnchors:
  常见误解: 独立接收请求为什么还会互相等待
  生产边界与防坑速查表: 跨机专家组上线前的核对项
  放到-glm-双机ep16-是跨机的第一档: 在昇腾上组要多大才走得上-mc2
  复杂异构实战对照glm-双机-ep16-跨机第一档: 在昇腾上组要多大才走得上-mc2
  双机-16-卡对照ep16-跨机第一档与外置-72-服务差异: 在昇腾上组要多大才走得上-mc2
summary: >-
  大规模 EP（wide-EP）把 MoE 模型的路由专家摊到多台服务器上；本页讲清跨机专家摊薄与 (M-1)/M 跨机代价、外置 DP 负载均衡与 P/D 独立专家域、8 台 A3 官方示例、Qwen3-30B-A3B
  与 A2 MC2 规模门槛及分层通信与跳过 DP 同步边界。
aliases:
  - Large-Scale EP
  - 大规模专家并行
  - 大规模 EP
  - wide-EP
  - 分层通信
  - enable_mc2_hierarchy_comm
  - should_skip_allreduce_across_dp_group
  - Distributed DP Server
  - 分布式 DP server
  - 外置 DP 负载均衡
  - external DP LB
  - data_parallel_external_lb
  - large_scale_ep
  - VLLM_ASCEND_EXTERNAL_DP_LB_ENABLED
  - load_balance_proxy_server_example
  - external_online_dp
chapters:
  - '14'
order: 20
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/large_scale_ep.md#L1-L473'
  - 'vllm@62d4bc3c:docs/serving/data_parallel_deployment.md#L75-L110'
  - 'vllm@62d4bc3c:docs/serving/expert_parallel_deployment.md#L279-L304'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L724-L754'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L2476-L2521'
  - 'vllm@62d4bc3c:vllm/entrypoints/cli/serve.py#L82-L157'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L326-L466'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1452-L1520'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L2220-L2247'
  - 'vllm-ascend@4fdaeb39:examples/disaggregated_prefill_v1/load_balance_proxy_server_example.py#L421-L451'
  - 'vllm-ascend@4fdaeb39:examples/disaggregated_prefill_v1/load_balance_proxy_server_example.py#L954-L1126'
  - 'raw:sha256-d990647916dbe31b7c0c53a1b86e440803a723eba04c54600568020a9bb4461d.md#L1-L924'
  - 'https://arxiv.org/abs/2506.12708'
  - 'https://arxiv.org/abs/2503.20377'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L710-L715'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1086-L1112'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1442-L1451'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L1067-L1087'
  - "vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1325-L1328"
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: collective-communication
    kind: builds-on
    note: 理解 All-to-All、All-Gather 与跨机比例 (M-1)/M 的传输量规律
  - to: cann-hccl
    kind: builds-on
    note: 区分机内 HCCS 与跨机 RoCE/RDMA 两级物理链路以及 HCCL 通信域建组边界
  - to: data-parallel
    kind: builds-on
    note: 理解请求副本与 EP 组的关系以及空闲 DP 组陪跑机制
  - to: expert-parallel
    kind: builds-on
    note: 理解专家放置和 Dispatch/Combine 派发组合
contradicts: []
updated: '2026-12-28'
origin: gap
rawSources:
  - >-
    raw/sha256-2faf61f38f71203ce1cbe5aff2e0f61fff521b605249a2aa721244f207336c4c.md
  - >-
    raw/sha256-d990647916dbe31b7c0c53a1b86e440803a723eba04c54600568020a9bb4461d.md
---

## 大规模 EP 是什么？

把一套混合专家（MoE）模型的路由专家分到几十张卡上，每卡只需常驻少数专家。代价是每经过一层 MoE，词元（token）都要发往选中专家所在的卡，再把结果送回。专家组跨越多台服务器后，哪些交换要走跨机网络？

```wiki-diagram
file: large-scale-ep-plate-cutaway
```

先回顾 [EP（专家并行）](expert-parallel.md)：MoE 每层有一池路由专家，router（门控路由器）为每个 token 选分数最高的 $k$ 个。EP 把这池专家整份分到多卡上：token 的隐藏向量（hidden）被 **dispatch（派发）**到持有对应专家的卡计算，再 **combine（收回组合）**回源卡按权重相加。合存一套专家的这组卡叫一个 **EP 组**。

把 EP 组从一台机器的 4 张卡拉大到两台机器的 8 张卡，专家放置、跨机通信和热点偏斜会同时变化。沿用 EP 页的 4 个 token 示意（「我、吃、了、苹果」，可来自四条不同请求），8 个路由专家 `E0–E7`、每 token 选 `k = 2` 个（我→E3/E4、吃→E2/E1、了→E3/E7、苹果→E3/E5）：

```wiki-diagram
file: large-scale-ep
```

对照上下两半可以看到三个直接变化：

- **每卡专家减半（`2 → 1`）**：专家常驻显存，EP 组越大每卡权重越轻；
- **派发走向跨机（`0 → 3` 份）**：同样 7 份远端派发，EP4 全在机内高速互联（**HCCS**）完成，EP8 有 3 份跨到另一台机器（经跨机 **RDMA / RoCE** 远程直接内存访问网络），而 dispatch 与 combine 是同步屏障，跨机尾时延直接拖住整层；
- **热点偏斜加剧**：热门专家 `E3` 被 3 个 token 选中，EP4 下最忙卡 4 份（均 2 份），EP8 下 `E3` 独占卡 3 收到 3 份（均降到 1 份，另两卡空转），最忙卡的降幅远慢于平均负载。

组铺到几十台机器后，服务入口也要重组：常改为每个 [DP（数据并行）](data-parallel.md) rank 自成一套独立 HTTP 服务，由外置路由代理分发请求，并配合 **PD 分离**（预填充 Prefill 与解码 Decode 拆池部署）隔离不同负载。外部代理只选请求入口，进 MoE 层后 token 仍按路由结果跨机找专家。

## 为什么要把 EP 组铺这么大，代价在哪？

**在专家均匀常驻的设定下，EP 组越大，每卡分摊的专家权重越少，能为 [KV cache](kv-cache.md)（键值缓存）腾出更多高带宽显存（HBM）空间；代价是派发目标更散、跨机占比升至 $(M - 1)/M$，且全组进度被最慢的卡拖住。**

延续 EP 页的示意模型（40 层、每层 128 个专家、单专家 `12 MiB`，专家总重 `60 GiB`）：

$$M_{\text{all}} = 40 \times 128 \times 12\text{ MiB} = 60\text{ GiB}, \qquad M_{\text{rank}} = \frac{M_{\text{all}}}{\text{EP}}$$

| 并行档位（示意模型，共 `60 GiB` 专家权重） | 每卡每层专家数 | 每卡常驻专家权重 |
| --- | --- | --- |
| `EP4` | `32` 个 | **`15 GiB`** |
| `EP16` | `8` 个 | **`3.75 GiB`** |
| `EP64` | `2` 个 | **`960 MiB`** |

省出的显存用于扩大并发 KV cache，且当全组更多 token 命中同一专家时可提升权重复用率（见[矩阵乘与权重](matmul-and-weights.md#同一片权重为什么能处理多行输入)）。但有三笔硬代价必须对冲：

1. **跨机比例升高**：每 token 每层逻辑发 $k$ 份收 $k$ 份总量不变，但均匀分布于 $M$ 台机器时落到远端机器的比例约为 $(M - 1)/M$（2 台约 `1/2`，8 台高达 `7/8`）。
2. **热点木桶效应**：每卡只剩一两个专家时，热门专家没有同卡冷门专家摊平，需要[动态专家负载均衡（EPLB）](eplb.md)增设冗余副本。
3. **全组锁步与空闲陪跑**：MoE 层要求全 EP 组到场，暂无请求的 DP rank 也必须造假输入[陪跑](data-parallel.md#空闲的组由谁叫起来陪跑陪跑时算什么)。

| 对比维度 | 单机内 EP | 大规模跨机 EP（wide-EP） |
| --- | --- | --- |
| EP 组规模 | 单机 4–16 卡 | 多机几十至上百卡 |
| 每卡常驻专家数 | 较多 | 极少（往往仅 1–4 个） |
| dispatch / combine 链路 | 机内 HCCS | 大比例跨机 RDMA / 跨机 HCCS |
| 请求入口组织 | 内置单服务统一分派 | 常见每 DP rank 独立服务 + 外置代理 |

## 每个 DP rank 怎样各自成为一个服务？

**内置负载均衡**由主节点 API server（HTTP 接口进程）统一接流量并按队列打分分派给各 DP rank 的 EngineCore（核心调度引擎），DP 规模很大时主节点前端易成瓶颈。**外置负载均衡（external DP LB）**则让每个 DP rank 独立拉起一套完整服务（默认 1 个 API server + 本地 EngineCore + 本 rank 的 Worker 进程，只管本 rank），对外各自暴露端口，由外部代理分发请求；同时各 rank 启动时仍向约定的 DP 主节点地址/端口握手，组成同一个 MoE EP 通信组。vLLM 还提供折中的 **hybrid** 模式（每台机器一个入口分给本机 rank，机器间由外部代理分发）。注意外置 DP 分派要求 `DP > 1` 且仅对 MoE 模型开放；稠密模型无需跨副本协作，直接起互不相干的独立 vLLM 实例即可。

```wiki-diagram
file: large-scale-ep-flow
```

仓库自带的示例代理（`load_balance_proxy_server_example.py`）并非简单轮询，而是按请求体字节长 $L$ 估计各端的负载：挑 Decode 端比累计请求体长度，挑 Prefill 端比累计估分（因常数项 `120.0745` 占大头，请求长 10 倍时估分仅约 3 倍）：

$$\text{Score}_{\text{prefill}}(L) = \frac{L}{4} \times 0.0345 + 120.0745$$

| 请求类型（示例代理估分，示意） | 请求体长度 $L$ | 算式 | Prefill 估分 |
| --- | --- | --- | --- |
| 短请求 | `4,000 B` | $4{,}000 \div 4 \times 0.0345 + 120.0745$ | **约 `154.6`** |
| 长请求 | `40,000 B` | $40{,}000 \div 4 \times 0.0345 + 120.0745$ | **约 `465.1`** |

如上图右半所示，代理把请求发给选中的 Prefill 端并限制只生成 `1` 个 token；Prefill 端返回 KV 传输参数后，代理再转交选中的 Decode 端，由 Decode 端经连接器直连 Prefill 端拉取 KV cache（KV 数据不经过代理）。

## 为什么常和 PD 分离一起用？

**大规模 EP 常与 [PD 分离](pd-disaggregation.md)成对启用，根源在 MoE 层的全组同路规则。** 常规选路下，每步取全 DP 组各 rank token 数的**最大值**统一决定本步走哪条通信路：未超容量门槛走低时延的 **MC2**（通算融合快路径，仅发被选中的专家副本），一旦任一 rank 塞进一段把最大值推过门槛的长 prefill，全组只做 decode 的卡也被迫一起切出小批 `MC2` 路径——在 Atlas A2 上切入 **`ALLGATHER`** 并统一补齐行数，在 Atlas A3 上退回逐算子 eager **`ALLTOALL`**（虽不必统一补齐行数，但仍丧失图模式回放并需在同步屏障等长 prefill 完成；四族硬件动态选路完整状态机见[MoE 通信派发](moe-comm-dispatch.md#四族硬件调度状态机hardware_profilepy--ascend_forward_contextpy)）。

EP 组越大，被单张卡拖离小批通路的概率越高。假设每个 rank 每步独立以 $p = 5\%$ 概率带长 prefill（教学示意）：

$$P(\text{至少 1 个 rank 带长 prefill}) = 1 - (1 - p)^R$$

| DP Rank 总数 $R$（示意，$p = 5\%$） | 算式 | 至少 1 个 rank 带长 prefill 的概率 |
| --- | --- | --- |
| $R = 2$ | $1 - 0.95^2 = 0.0975$ | **约 `10%`** |
| $R = 16$ | $1 - 0.95^{16}$ | **约 `56%`** |
| $R = 64$ | $1 - 0.95^{64}$ | **约 `96%`** |

拆成 P（Prefill）与 D（Decode）两个独立专家域后，P 侧专攻大吞吐（可关图模式用逐算子 eager 执行），D 侧每步只有小批 decode，能稳留在 MC2 路径并开启 **graph mode**（图模式，录下算子序列整图回放）压低逐算子下发开销。代价是 P→D 之间要搬 KV cache 且两组机器需分别扩缩。

## 官方示例：8 台 A3 怎样分成 P、D 两个专家域

`vllm-ascend` 官方文档以 8 台 Atlas 800T A3（每台 16 个可见逻辑设备，物理卡与逻辑设备区分见[硬件与设备](hardware-devices.md)）部署 DeepSeek-R1（256 个路由专家、每 token 选 8 个）示范 4P4D（4 台预填充节点 + 4 台解码节点）组织方式（负载假设：平均输入 3.5k、平均输出 1.1k、上下文 16k、最大输入 7k；参数仅作布局示范，非通用调优结论）：

| 维度（8 台 A3 · DeepSeek-R1 官方示例） | Prefill 侧（P · 4 台） | Decode 侧（D · 4 台） |
| --- | --- | --- |
| 每台切分 | `2` 个 DP rank × `TP8` | `16` 个 DP rank × `TP1` |
| EP 专家域与 DP 主节点 | 每台自成独立 **`EP16`**（各台自当主节点） | 4 台合成唯一 **`EP64`**（共指第 5 台主节点） |
| 单步 token 上限 / 图模式 | `16384`（关图模式 `--enforce-eager`） | `256`（保留图模式） |
| 单 rank 并发上限 / 每设备专家数 | `4` 条 / `256 ÷ 16 = 16` 个专家 | `28` 条 / `256 ÷ 64 = 4` 个专家 |

```wiki-diagram
file: large-scale-ep-deploy
```

总计对外暴露 $4 \times 2 + 4 \times 16 = \mathbf{72}$ 个 HTTP 服务端点（P 侧 8 个、D 侧 64 个；注意服务数不等于进程数，P 侧每个 rank 占 8 个逻辑设备即有 8 个 Worker）。两侧搬运 KV cache 时，[Mooncake 连接器](mooncake-connector.md)按全局 DP rank、张量并行（TP）、流水线并行（PP）与预填充上下文并行（PCP）规模自动错开监听端口，因此全部服务共用同一基端口 `20001` 也不会冲突：

$$\text{handshake\_port} = \text{kv\_port} + \text{dp\_rank} \times (\text{TP} \times \text{PP} \times \text{PCP}) + \text{device\_index}$$

例如 D 侧（每 rank 1 卡）的 64 个 rank 依次占 `20001–20064`；P 侧每台机（每 rank 8 卡）的 0 号与 1 号 rank 分别占 `20001–20008` 与 `20009–20016`，四台 P 机靠 IP 区分。

## 在昇腾上，组要多大才走得上 MC2？

Atlas A2 先检查 `use_cann_megamoe()`，再检查融合档 `1` 且 `EP ≤ 32`。命中任一条件就走 `FUSED_MC2`。

**排除融合后，进入普通 MC2 须同时满足三道门槛：每卡路由专家数 $\le 24$、EP 组 $\ge 16$ 张卡、本步最大 token 数不超过动态容量上限；单台 A2 仅 8 张卡，因此 A2 跑 MC2 至少需要两台机器。Atlas A3 无前两条规模限制。**

把两条部署期规模门槛代入标准 MoE 模型 **`Qwen3-30B-A3B`**（每层 128 个路由专家、每 token 选 8 个）与上节 256 专家示例，差距立刻显露：

| 模型与 EP 组规模（Atlas A2 部署期判据） | 每卡路由专家数 | 是否跨过 A2 规模门槛 |
| --- | --- | --- |
| `Qwen3-30B-A3B` 单机 8 卡（`EP8`） | `128 ÷ 8 = 16`（$\le 24$ 达标） | **否**（`EP = 8 < 16` 被拦，只能走 `ALLGATHER`） |
| `Qwen3-30B-A3B` 双机 16 卡（`EP16`） | `128 ÷ 16 = 8` | **是**（按本步 token 数动态进 MC2） |
| 256 专家单机 8 卡（`EP8`） | `256 ÷ 8 = 32` | **否**（两条均不满足，只能走 `ALLGATHER`） |
| 256 专家双机 16 卡（`EP16`） | `256 ÷ 16 = 16` | **是**（按本步 token 数动态进 MC2） |

**物理链路与跨机加速手段。** 多机组成同一个 EP 组要求所有服务器位于同一局域网且 NPU 全互通：Atlas A2 机内走 **HCCS**、跨机走 **RDMA / RoCE**（用 `hccn_tool -i <0..7> -ping -g address` 预检）；Atlas A3 超节点机内机外均走 HCCS（用 `npu-smi info -t spod-info -i <0..7> -c <0|1>` 查双裸片 `superpodid`/`sdid`，用 `hccn_tool -i <0..15> -hccs_ping -g sdid <对端SDID>` 测跨机 HCCS，纯超节点组网下未接线 RoCE 口显示 `DOWN` 属正常；可直接切至[片间互联数据流 3D 视角](#/hardware?level=4&flow=interconnect)与[8 卡整机主板 3D 拓扑](#/hardware?level=2)观察机内互联与跨机网口布局）。面对大集群跨机尾时延，昇腾提供两类核心优化：

`v0.34.0` 已移除 `enable_mc2_hierarchy_comm`。在 `--additional-config` 中改用 `mc2_comm_alg`，可填 `""`（默认）、`"fullmesh"`、`"hierarchy"` 或 `"fullmesh_v2"`。后两项须有硬件支持。支持第二版全连接的设备会把 `"fullmesh"` 转成算子参数 `"fullmesh_v1"`。

- **A2 机内汇聚分层通信（`mc2_comm_alg = "hierarchy"`）**：不再让本机 8 张卡各自向远端发起零散跨机小包，而是先经机内 HCCS 汇聚同目标节点的 token，单跳跨机后再在目标机内二次分发。因分层通信要求各 rank 每步 token 数一致（`global_bs = 0`），它与“decode 跳过每步 DP 同步”互斥。 分层模式至多支持 512 个专家，不能同时开启融合 MC2。
- **A2 / A3 / Ascend 950DT 微块通算融合（`FUSED_MC2` / `CANN MegaMoe`）**：把 `dispatch → 专家分组矩阵乘 → combine` 切分成细粒度微块流水重叠，让网络搬运与计算并行推进。

```wiki-diagram
file: large-scale-ep-fig-hierarchy-comm
```

在 `v0.34.0` 主基线中，硬件画像驱动的 `select_moe_comm_method` 统一负责跨机选路（开启 **LoRA**［低秩微调适配器］叠加 EP 时强制走 `ALLTOALL`）；decode 侧若想跳过每步跨 DP 元数据同步（`should_skip_allreduce_across_dp_group`），必须同时满足：MoE 的 `kv_consumer` 角色、关闭分层通信与 `MegaMoe`、decode 最大批命中 `MC2 / FUSED_MC2`，并且满足「prefill 最大批也走 MC2 且图模式不分 P/D」或「开启 `recompute_scheduler_enable`」。若 `qkv_iproj_tensor_parallel_size > 1`，或目标模型的 `finegrained_tp_config.requires_graph()` 为真，则仍须同步。

关于双机 16 卡混合模型作为跨机第一档（EP16、每卡 18 专家跨过 A2 MC2 门槛，但仍用单前端 + `headless` 内置分派且未做 PD 分离）以及场景 M 113 倍载荷跃升的完整对照，已归档至独立全案分册：[GLM-5.3-Flash 并行与通信分册](glm-5-3-flash-parallel-comm.md#跨机-ep16-专家分置mc2-与-allgather-选路场景-m-整批账与-eplb)。

## 超节点时代：CloudMatrix 384 / UB-Mesh 的跨域流量账

传统 8 卡服务器一旦把 EP 组拉过 8 卡，每层派发就不得不穿过“机内高速互联 → 跨机 RDMA”的带宽悬崖。新一代**超节点（Supernode）**架构正是为了把大规模 EP 整组重新装回高速域而设计的：以 **CloudMatrix 384** 为例，它将 `384` 颗昇腾 910C（`48` 个 `8` 卡计算节点）通过全对等的 **Unified Bus（UB）** 平面直连，单颗双 die 910C 单向 UB 带宽达 `392 GB/s`（单 die `196 GB/s`），足以把高达 `EP320` 的超大专家组完整放进同一个超节点高速域内；只有跨越超节点边界时，才回落到单颗双 die 910C `400 Gbps`（`50 GB/s`，单 die `200 Gbps`）的 RDMA 平面（两者单向带宽相差约 **`7.84×`**）。**UB-Mesh** 则进一步采用分层局域 $n$D-FullMesh 拓扑，在更大集群中控制跨层切面跳数。

```wiki-diagram
file: large-scale-ep-plate-ub-mesh-cutaway
```

无论底层拓扑如何演进，单层 MoE 跨过高速域边界落到慢速跨 Pod RDMA 平面的双向流量（dispatch 发 + combine 收，系数 `2`）都可以用同一笔跨域流量账衡量：

$$B_{\text{cross-domain}} = 2 \cdot N_{\text{tok}} \cdot k \cdot p_{\text{cross}} \cdot H \cdot b_{\text{elem}}$$

以单步每卡承载 $N_{\text{tok}} = 256$ 个 token、每 token 选 $k = 8$ 个专家、隐藏维 $H = 4{,}096$、`BF16`（$b_{\text{elem}} = 2\text{ B}$）为例，单层全量派发加收回合计 $2 \times 256 \times 8 \times 4{,}096 \times 2\text{ B} = \mathbf{32.0\text{ MiB}}$；不同部署拓扑对慢速 RDMA 切面的冲击立见高下：

| 专家域与放置形态（示意：单层 $32.0\text{ MiB}$ 总交换量） | 跨域路由占比 $p_{\text{cross}}$ | 落入跨 Pod RDMA 慢速域流量 |
| --- | ---: | ---: |
| 跨两个 Pod 均匀散放专家 | `50%` | **`16.0 MiB / 层`** |
| 拓扑感知局域放置（热专家尽量同域聚合） | `15%` | **`4.8 MiB / 层`**（跨域降 `70%`） |
| 整组落入单超节点 UB 域内（如 CloudMatrix 384 跑 EP320） | `0%` | **`0 B / 层`**（全部留在单卡 `392 GB/s` UB 平面） |

工程选型要看清一条边界：把整个 Decode EP 组收进单超节点 UB 域，能把最频繁的**每层 token 派发/收回**彻底移出 RDMA；但当 EP 必须跨越多个超节点，或 P 池与 D 池分布在不同超节点间搬运 KV cache 时，RDMA 切面依旧是瓶颈。此时需要把“超节点硬件高速域”和 [EPLB 拓扑感知放置与跨机搬运限流](eplb.md#拓扑感知放置与单卡故障容错)区分规划——前者压低每步高频 token 跨域，后者约束低频重排时的跨机权重搬运。

## 独立接收请求为什么还会互相等待

各 rank 有自己的 HTTP 入口和队列，进入 MoE 层仍须全组同步。一个 rank 的长预填可能让全组离开 MC2 路径。MC2 靠收发与计算重叠减少等待，载荷比 ALLGATHER 小则源于只发送选中专家所需的 token 副本。

若专家在 $M$ 台机器间均匀分布且路由均匀，跨机占比约为 $(M-1)/M$。增加卡数也未必降低最忙卡的耗时。可以分别规划预填和解码的专家组，例如 P 侧四组 EP16，D 侧一组跨四机的 EP64。

## 跨机专家组上线前的核对项

分别确认 `--enable-expert-parallel`、外置 DP 负载均衡参数、路由代理和 P/D 拓扑。只开启专家并行不会自动配置外部路由。

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **稠密模型或 `DP <= 1` 强开外置 DP LB** | `data_parallel_external_lb` 要求 `DP > 1` 且仅支持 MoE；指定 `--data-parallel-rank` 时 `data_parallel_size_local` 只能为 `1` 或省略 | 启动抛 `ValueError`；稠密模型直接起互不相干的独立 vLLM 实例 |
| **混用多种 DP 分派模式** | 同时传入 `external_lb`、`hybrid_lb` 或 `multi-port` 中的两项以上 | 启动抛 `ValueError: Cannot use more than one data parallel load balancing mode.` |
| **照抄旧文档废弃键或无效环境变量** | `v0.34.0` `additional_config` 默认严格校验拒绝未知键（如旧文档中的 `enable_weight_nz_layout`、`enable_prefill_optimizations`）；`VLLM_ASCEND_EXTERNAL_DP_LB_ENABLED` 全仓无读取 | 严格模式直接启动报错，无效环境变量静默失效；以 `v0.34.0` 现役字段与 `examples/external_online_dp` 模板为准 |
| **只靠环境变量传 DP 参数误当外置分派** | 仅设 `VLLM_DP_SIZE` / `VLLM_DP_RANK` 而不传 `--data-parallel-rank` 命令行参数 | 仅在 `DP=1` 时触发回退读取，不等同完整外置 HTTP 分派；生产务必显式传 CLI 参数 |
| **分层通信与跳过 DP 同步冲突** | `mc2_comm_alg="hierarchy"` 要求各 rank 等宽 `global_bs=0` | `should_skip_allreduce_across_dp_group` 强制返回 `False`，每步继续做 DP 同步 |
| **示例 proxy 参数与 JSON 尾逗号坑** | `load_balance_proxy_server_example.py` 仅接受逐个列出的 hosts/ports（无 `*-num`/`*-inc` 参数）；`--kv-transfer-config` 严格 JSON 拒尾逗号 | 启动报参数解析错或配置校验库 `pydantic` 报 `json_invalid`；核对严格 JSON 与完整端点列表 |

## 对照源码

### 怎么开

- **外置 DP 负载均衡与 EP 入口**：模型须为 MoE，打开 `--enable-expert-parallel`、设置 `DP > 1`，每个服务进程显式传入 `--data-parallel-rank`、`--data-parallel-address`、`--data-parallel-rpc-port`（`data_parallel_external_lb` 置真后本地 DP 固定为 `1`、`local_engines_only=True`、默认 `1` 个 API server）[C4][C5][C6]。
- **Mooncake KV 传输端口偏移**：连接器按全局 DP rank 自动偏移监听端口，避免同机多 DP 冲突[C9]：

  ```
  side_channel_port = kv_port + data_parallel_rank × tp_size × pp_size × pcp_size
  handshake_port    = side_channel_port + device_index
  ```

- **示例代理与 P/D 调度**：`load_balance_proxy_server_example.py` 按 `_priority` 选最小负载端点，发给 P 侧时注入 `do_remote_decode=True` 与 `max_tokens=1`，再将返回的 `kv_transfer_params` 转交 D 侧直连拉取 KV[C10][C11]。

### 源码位置

- **官方部署指南**：8 台 A3 4P4D 示例、物理全互通前提与 3.5k/1.1k 负载条件见 `large_scale_ep.md`[S1]；上游内置前端瓶颈、hybrid 与外置分派设计及 P/D 分后端建议见上游文档[S2][S3]；离线核验快照见[S12]。
- **外置分派、选路与跳过同步（`v0.34.0`）**：`local_engines_only`、稠密模型拦截与四种分派启动分支在 `parallel.py`、`arg_utils.py` 与 `serve.py`[C4][C5][C6]；硬件画像驱动的 `select_moe_comm_method` 在 `ascend_forward_context.py`[C7]；`should_skip_allreduce_across_dp_group`（含 `hierarchy` / `MegaMoe` / `recompute` 守卫）在 `utils.py`[C8]。 `mc2_comm_alg` 的枚举、校验与传给算子的值分别见 [C15][C16][C17]。上游弹性 EP 要求启用 EPLB，允许外置分派，拒绝混合模式 [C18]。昇腾平台会拒绝弹性 EP 与 EPLB 的组合 [C19]。
- **超节点拓扑与推演待核边界**：CloudMatrix 384（384 颗双 die 910C、单卡 `392 GB/s`［单 die `196 GB/s`］UB 与单卡 `400 Gbps`［单 die `200 Gbps`］RDMA、EP320）与 UB-Mesh 分层局域拓扑见公开架构论文[S13][S14]；`60 GiB` 专家摊薄表、$1 - 0.95^R$ 拖离概率、$32.0 / 16.0 / 4.8\text{ MiB}$ 跨域流量账与示例代理估分对比为教学设定与公式推算[A][D]；跨机真实流量占比、分层通信收益、热点专家峰均比及官方示例 D 侧（`256` token / `28` 并发）是否实际命中跳过 DP 同步，仍缺现场 HCCL / 网卡 trace 与启动日志实测[I]。
