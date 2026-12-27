---
id: moe-comm-dispatch
title: MoE 通信调度状态机与运行期权重重切分：AllGather / MC2 / Fused MC2 / MegaMoe / AllToAll 与 WeightSwitchMixin
type: concept
origin: direct
legacyAnchors:
  一笔直觉账为什么小批选-mc2大批切-alltoall: 批量怎样影响通信等待
  常见误解: 怎样判断一层实际走了哪条路径
  生产边界与防坑速查表: 通信路径与缓冲区如何匹配
summary: >-
  vllm-ascend v0.30.0 将四族昇腾硬件的 MoE 通信收拢进 HardwareProfile 与 select_moe_comm_method 状态机，依动态 mc2_tokens_capacity 切换 AllGather / MC2 / MegaMoe / AllToAll，并以 WeightSwitchMixin 实现运行期权重零拷贝重切分。
aliases:
  - MoE 通信状态机
  - MoE 通信派发
  - MoECommType
  - MoECommPolicy
  - select_moe_comm_method
  - AllGather
  - AllToAll
  - MC2
  - Fused MC2
  - FUSED_MC2
  - MegaMoe
  - CANN_MEGAMOE
  - symm buffer
  - dispatch_ffn_combine
  - DispatchFFNCombine
  - npu_moe_distribute_dispatch
  - npu_moe_distribute_combine
  - MoeDistributeDispatch
  - MoeDistributeCombine
  - MoeDistributeDispatchV2
  - MoeDistributeCombineV2
  - mc2_tokens_capacity
  - set_mc2_tokens_capacity
  - WeightSwitchMixin
  - OProjWeightSwitchMixin
  - 运行期权重重切分
chapters:
  - '14'
order: 35
sources:
  - 'https://arxiv.org/abs/2412.19437'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/large_scale_ep.md#L1-L30'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L279-L383'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_forward_context.py#L27-L426'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/moe_comm_method.py#L211-L606'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/token_dispatcher.py#L153-L645'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L660-L1161'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L4336-L4346'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_runner.py#L738-L749'
  - 'vllm-ascend@c09d3e20:vllm_ascend/weight_switch/linear.py#L146-L565'
  - 'vllm-ascend@c09d3e20:vllm_ascend/weight_switch/o_proj.py#L13-L80'
  - 'vllm@ced6857a:vllm/config/vllm.py#L1840-L1850'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: hardware-devices
    kind: builds-on
    note: 四族昇腾芯片（A2/A3/310P/950DT）的硬件能力画像直接决定可选的 MoE 通信策略枚举
  - to: collective-communication
    kind: builds-on
    note: 先掌握 All-Gather、All-to-All 与 MC2 的数据交换语义与传输量差异
  - to: data-parallel
    kind: builds-on
    note: 多 DP 组步宽对齐与是否开启跨 DP 专家并行直接触发不同的派发策略与缓冲约束
  - to: expert-parallel
    kind: builds-on
    note: 先掌握专家并行中路由专家跨卡分散与 Dispatch/Combine 的基本逻辑，再看不同硬件与批长下的选路状态机
  - to: expert-parallel
    kind: variant-of
    note: 在基础 EP Dispatch/Combine 之上，按硬件画像与每步批长动态切换 AllGather / AllToAll / MC2 / MegaMoe 四条通路，并辅以 WeightSwitchMixin 运行期权重重切分
  - to: hccl-buffer
    kind: builds-on
    note: 常规 MC2 与融合 DispatchFFNCombine 的容量上限受 HCCL_BUFFSIZE 约束，而新一代 CANN MegaMoe 改走独立对称内存 symm buffer
  - to: large-scale-ep
    kind: builds-on
    note: 多机大规模 EP 的跨机分层通信、全组按 max(tokens) 选路与跳过 DP 同步守卫都直接受本页状态机裁决
  - to: moe
    kind: builds-on
    note: MoE 路由选专家与加权汇总决定跨卡分发与回收的张量本体，本页展开昇腾四族硬件在 AllGather、MC2、MegaMoe 与 AllToAll 间的通信选路状态机与权重重切分
contradicts: []
updated: '2026-12-02'
---

同一个混合专家模型（MoE），处理一条短请求和同时处理一批长提示词时，可能走不同的通信路径。进入 MoE 层前，`select_moe_comm_method` 会结合芯片、专家并行（EP）规模、配置和本步 token 数选择分发方式。

## 先用 4 张卡看懂：MoE 通信在发什么、为什么会选不同的路

先把两个基本词立住（概念详见[专家并行（EP）](expert-parallel.md#ep-怎么做4-个-token-走一遍)）：**路由专家（routed experts）**指一整层里所有可供门控网络（router）挑选的专家全集；**共享专家（shared expert）**则不参与挑选，每个 token 都会经过它。

用一个**4 卡小算例**走完一次分发与收回：假设整层共 `8` 个路由专家（`E0..E7`），按专家并行（EP）平均分到 `4` 张卡上（卡 0 放 `E0, E1`，卡 1 放 `E2, E3`，卡 2 放 `E4, E5`，卡 3 放 `E6, E7`）。卡 0 上来了 `1` 个 token，router 为它挑出 `top_k = 2` 个目标专家——比如 `E3`（在卡 1）和 `E6`（在卡 3）：

1. **Dispatch（派发）**：卡 0 把这个 token 的隐藏向量分别发往卡 1 和卡 3（若挑中本卡 `E0`，就留在本地）。
2. **本地计算**：每张卡只用自己持有的专家权重，对收到的 token 做前馈网络（FFN）计算。
3. **Combine（收回）**：卡 1 和卡 3 把算出的结果传回源卡 0，卡 0 按 router 权重加权求和，拼回原来的 token 顺序。

流程只有三步，但真实推理会撞上两个截然相反的瓶颈。**Decode 阶段**每卡只有几个 token，发完再算再收的小包同步和内核启动开销占主导，最需要把“发-算-收”压进核内或融合算子（`MC2` / `FUSED_MC2`）。

**Prefill 阶段**每卡一次上千个 token，小包启动占比微乎其微，带宽与通信缓冲成了主矛盾，通常会切到只发目标专家的 `ALLTOALL`，或在满足模型门控与对称缓冲时改走 `MegaMoe`。不同昇腾芯片家族支持的算子不同，叠加低秩微调适配器（**LoRA**，挂在主权重旁的可切换小矩阵分支）时又无法插进整块融合 C++ 算子，因此引擎在每次前向之前都需要统一状态机选路；A3 与 950DT 的触发边界及后文提到的稠密层运行期权重重切分 `WeightSwitchMixin`，分别收束在下方对应小节对照。

## 四族硬件调度状态机：`hardware_profile.py` + `ascend_forward_context.py`

理解了“小批要低同步延迟、大批要省带宽/大缓冲”的动机，就能看懂 `v0.30.0` 为什么把四族昇腾硬件抽象进 `HardwareProfile` 与 `MoECommPolicy` 策略枚举，再由 `select_moe_comm_method` 按两道全局闸门和四条策略分支实时裁决：

```wiki-diagram
file: moe-dispatch-specimen-state
```

先看 `v0.30.0` 对 `enable_fused_mc2` 的两步预处理。配置读取期若用户传 `0` 或 `1`，`_MEGA_MOE_SUPPORTED` 置为 `False`。若传 `=2`，则按能否导入 `cann_ops_transformer`（昇腾融合大模型算子扩展包）设置 `_MEGA_MOE_SUPPORTED`，并统一将 `self.enable_fused_mc2` 规范化为 `1`（后续 `v0.34.0+` 新增 `=3` 融合共享专家，见文末版本差异）。

紧接着 `derive_and_validate()` 依次校验两项规则：

- **规则 1（`MiniMaxM3` 缺包拒启）**：此拒启只看三项条件——归一化后 `enable_fused_mc2 == 1`、`is_minimax_m3` 为真且 `is_mega_moe_supported()` 为 `False`。用户传 `=1` 或传 `=2` 却缺 `cann_ops_transformer` 时均命中。常规启动经 `VllmConfig.__post_init__` 校验时外层抛出 `pydantic_core.ValidationError`（`type=assertion_error`）；直接单测 `init_ascend_config` 时见原始 `AssertionError`。传 `enable_fused_mc2=0` 不命中。
- **规则 2（模型门控不达标清零）**：仅当同时满足已传 `enable_fused_mc2=2` 激活探测且装有 `cann_ops_transformer`（即 `is_mega_moe_supported()` 为真）时，才调用 `_is_megamoe_supported_by_config(vc)`（含 `MiniMaxM3`）。不达标会把归一化后的 `enable_fused_mc2` 清零。反之若显式传 `=1`（即便装有该包，`_MEGA_MOE_SUPPORTED` 仍置 `False`），或非 `MiniMaxM3` 传 `=2` 缺包，`=1` 会保留并按硬件策略截入旧融合。

随后在每次前向时按两道前置闸门与四套硬件策略分支选路：

1. **两道全局前置闸门（高于一切硬件策略）**：
   - 未开 EP 或 `ep_world_size == 1` → 一律走 **`ALLGATHER`**（单卡判断排在 LoRA 之前，即便开 LoRA 仍走 `ALLGATHER`）。
   - 开启 LoRA（低秩适配器）、启用 EP 且 `ep_world_size > 1` → 一律强制走 **`ALLTOALL`**（融合 C++ 算子无法插桩 LoRA）。
2. **Atlas A2（`CAPACITY_AND_EXPERT_DENSITY`）**：要求每卡专家数 $\le 24$、`ep_world_size >= 16` 且 `num_tokens <= mc2_tokens_capacity`。三者同时满足才走 **`MC2`**；任一不满足即回落 **`ALLGATHER`**（A2 不切 `ALLTOALL`，也不含 `CANN_MEGAMOE`）。
3. **Atlas A3（`FUSED_OR_CAPACITY`）**：
   - **优先判 `use_cann_megamoe(vllm_config)`**：须原配置传 `=2` 且装有 `cann_ops_transformer` 使 `is_mega_moe_supported()` 为真、`enable_fused_mc2 == 1`、`1 < EP <= 64` 且无 LoRA。同时须在校验期通过非 A5 尺寸与量化门控：`hidden_size ∈ [1024, 8192]` 且被 512 整除，`moe_intermediate_size ∈ [1024, 3072]` 且被 512 整除。量化仅支持无量化（`None`）、`w8a8`、`w4a8`、`w8a8_dynamic` 或 `w4a8_dynamic`（如 `fp8` 返回 `False`）。全部命中才走 **`FUSED_MC2`**（`MegaMoe`）。如 `Qwen3-30B-A3B`（`768 < 1024`）传 `=2` 且装包时会在校验期被清零归 `0`；若直接显式传 `=1`，即便装包也不激活 `MegaMoe`，仍保留 `=1` 走下方旧融合。
   - **次判旧融合截流**：未走 `MegaMoe` 时，只要当前 `enable_fused_mc2 == 1` 且 `EP <= 32`，就绕过 `mc2_tokens_capacity` 直接走 **`FUSED_MC2`**。此处调用旧融合 `dispatch_ffn_combine`，显式传 `=1`（不论是否装包）或非 `MiniMaxM3` 传 `=2` 缺包均会命中。
   - **其余常规路径**：批长未超 `mc2_tokens_capacity` 走 **`MC2`**，超限则切 **`ALLTOALL`**。
4. **昇腾 950 / A5（`CAPACITY_AND_WORLD_SIZE`）**：
   - **选路条件**：须 `enable_fused_mc2 == 1` 且 `is_mega_moe_supported()` 为真（即传 `=2` 有包），并通过下方 **A5 独立门控**，选择器才返回 **`FUSED_MC2`**。未装该包（非 `MiniMaxM3`）或传 `=1` 均跳过 `FUSED_MC2`。MTP（多词预测）草稿层若量化不在 `A5_SUPPORT_MEGA_MOE_QUANT_TYPES` 内，同样跳过融合落回下方分支。
   - **前向 `EP > 64` 分叉**：A5 选路器未限 `EP <= 64`，但前向入口按 `use_cann_megamoe(vllm_config)` 写入 `forward_context.use_mega_moe`（要求 `1 < EP <= 64`）。因此 **`EP <= 64` 时才走 `CANN MegaMoe`**；若 **`EP > 64`** 仍开融合，选路仍返回 `FUSED_MC2` 但 `use_mega_moe` 为 `False`。此时运行期跌入 `FusedMC2CommImpl` 的 `else` 分支，先校验 `w1_scale_bias` / `w2_scale_bias` 非空再调用 `dispatch_ffn_combine`。
   - **A5 独立门控（`_is_a5_megamoe_supported_by_config`）与 A3 不同**，拆成三条核对：
     - **隐藏维 `hidden_size`**：须属于 `{1024, 2048, 3072, 4096, 5120, 6144, 7168, 8192}`（例如 `1536` 虽能被 512 整除，在 A5 仍被拒）。`KimiK3` 另允许 `3584`，并改读 `routed_expert_hidden_size`。
     - **专家中间维 `2 * moe_intermediate_size`**：须在 `{1024, 2048, 3072, 4096, 7168}` 内（`MiniMaxM3` / `KimiK3` 另允许 `6144`）。按此换算，`moe_intermediate_size=512` 通过，而 `768` 与 `2560` 均被拒。
     - **并行整除与 `top_k`**：配置门控（`ascend_config.py`）要求 `ep_world_size = world_size_across_dp // pp >= 2`、`num_experts % ep_world_size == 0` 且 `1 <= num_top_k <= 32`（注意 `v0.30.0` 运行期选路器 `ascend_forward_context.py` 尚直接使用未除 `pp` 的 `world_size_across_dp`，自 `v0.32.0rc+` 起两者统一除以 `pp`，见文末版本切片）。
   - **常规批长选路**：未命中上述融合分支时，若批长未超限且 `world_size > 1` 走 **`MC2`**。
   - **超限后静态启发式回退**：若 `world_size <= num_experts_per_tok` 直接走 **`ALLGATHER`**，否则走 **`ALLTOALL`**。注意源码只静态比较这两个数，不检查本步路由 ID 实际落到几张卡。
5. **Atlas 310P（`ALLGATHER`）**：兼容硬件族，固定走 `AllGatherCommImpl310`。

## 四类 MoE 通信实现各自做什么？

| 通信模式（`MoECommType`） | 底层核心算子与实现类 | 通信与计算关系 | 典型适用场景 |
|---|---|---|---|
| **`ALLGATHER`** | `AllGatherCommImpl`：`All-Gather` 汇聚全批 token + `npu_moe_init_routing_v2` / `npu_moe_token_unpermute` | 先广播整批，再各自过滤本卡专家，尾部规约 | `EP=1`、`310P` 兼容硬件或 A2 非 MC2 场景。950DT 未命中 `FUSED_MC2` 且批长超 `mc2_tokens_capacity` 时，也覆盖 `world_size <= top_k` 小集群 |
| **`ALLTOALL`** | `AlltoAllCommImpl`：`TokenDispatcherWithAll2AllV` 变长点对点 `All-to-All-v` + `npu_grouped_matmul` | 仅把每个 token 发给目标专家卡，免全量复制 | A3 大批 Prefill（未走融合且超 `mc2_tokens_capacity`）。950DT 未走融合、超限且 `world_size > top_k`（`<= top_k` 改走 `ALLGATHER`）。`ep_world_size > 1` 开 LoRA 时强制走此路（`= 1` 先走 `ALLGATHER`） |
| **`MC2`** | `MC2CommImpl`：`npu_moe_distribute_dispatch_v2` + 分组矩阵乘 + `npu_moe_distribute_combine_v2` | 把 Dispatch/Combine 通信与片上核调度紧耦合，大幅压低小包同步时延 | **小批 Decode 主力**（占用昇腾集合通信库 HCCL 的 `HCCL_BUFFSIZE` 缓冲，见 [HCCL buffer](hccl-buffer.md)） |
| **`FUSED_MC2` / `MegaMoe`** | `FusedMC2CommImpl`：`use_mega_moe` 为真（`=2`、有包、过门控且 `1 < EP <= 64`）走 **`CANN MegaMoe`**。否则走 `else` 分支调 `dispatch_ffn_combine`（A3 `=1` 且 `EP ≤ 32`，或 A5 `EP > 64`） | 将 Dispatch、门控上投影、SwiGLU（门控线性单元）激活、下投影与 Combine 揉进单一超级算子，支持通信计算深度流水重叠 | A3 与 950DT（`EP ≤ 64`）高吞吐融合主力。A5 `EP > 64` 开融合会跌入 `else` 分支并校验 `w1_scale_bias`。**`MegaMoe` 走对称内存 `symm buffer`，不吃 `HCCL_BUFFSIZE`** |

## 批量怎样影响通信等待

用一组**示意数**算清小批 Decode 和大批 Prefill 的差别。假设一台 16 逻辑设备的 Atlas A3 集群按 **张量并行 `TP = 1`、数据并行 `DP = 16`、专家并行 `EP = 16`** 运行（`Qwen3-30B-A3B` 口径；机内与跨卡互联结构可结合[硬件 3D 互联透视](#/hardware?level=4&flow=interconnect)对照）。每 token 激活 `top_k = 8` 个专家，隐藏维 `H = 2048`，BF16（脑浮点 16 位）占 `4 KiB/token`，未开融合即 `enable_fused_mc2 = 0`。常规 `MC2` 每卡缓冲上限 `L_rank = 512` token，因 `TP = 1` 故 `mc2_tokens_capacity = 512 × 1 = 512`。下文会说明扩至 `TP = 8` 时该容量会乘以 `8` 变 `4,096`。比较链路流量前，先把**全批拼齐缓冲**、**单阶段跨卡收发量**与**均衡路由下的组平均往返**三个口径对齐（暂略 router 分数与同目的卡副本合并）：

- **`AllGather` 路径**：拼齐后的全批缓冲为 $\text{EP} \times B_{\text{rank}} \times 4\text{ KiB}$（含本卡自有的 $1$ 份），均衡 Ring 下入口 `All-Gather` 的**单卡跨卡远端接收量与发送量**均为 $(\text{EP} - 1) \times B_{\text{rank}} \times 4\text{ KiB}$；算上出口同规模 `Reduce-Scatter`（规约散射，各卡求和后按段取回本卡分片），主隐藏态**一进一出单卡发送总量**为 $2(\text{EP} - 1) \times B_{\text{rank}} \times 4\text{ KiB}$。
- **`AllToAll` 路径**：入口 `Dispatch` 按各卡本批输入 `input_splits` 外发，因此**单卡 Dispatch 发送量**有严格上界 $\text{top\_k} \times B_{\text{rank}} \times 4\text{ KiB}$（假设 `top_k` 全落远端且未合并同卡重复目的地；均匀命中扣掉本卡 $1/\text{EP}$ 份时约 $\text{top\_k}\frac{\text{EP}-1}{\text{EP}} B_{\text{rank}} \times 4\text{ KiB}$）。但出口 `Combine` 是把**本卡收到的别卡请求算完后按 `output_splits` 送回源卡**：只有路由均匀或按全组平均时，单卡 Combine 才与 Dispatch 对称、**全组平均往返上界**为 $2 \times \text{top\_k} \times B_{\text{rank}} \times 4\text{ KiB}$；一旦出现热点专家（大量 token 集中落到少数卡），热点卡的 `Combine` 发送量随实际接收量（`output_splits` 之和）放大，可能超过该均摊往返界。

$$\text{Send}_{\text{AG+RS, card}} = 2(\text{EP} - 1) B_{\text{rank}} H \cdot 2\text{ B}, \qquad \text{Send}_{\text{A2A, dispatch, card}} \le \text{top\_k}\cdot B_{\text{rank}} H \cdot 2\text{ B}, \qquad \overline{\text{Send}}_{\text{A2A round-trip, group}} \le 2\,\text{top\_k}\cdot B_{\text{rank}} H \cdot 2\text{ B}$$

| 场景（`TP = 1, DP = 16, EP = 16`，`top_k = 8`，`H = 2048`，BF16 脑浮点 16 位，开 `enable_prefill_mc2` 示意） | 每卡输入 $B_{\text{rank}}$ | `AllGather` 路线单卡流量（同口径发送量） | `AllToAll` 路线 Dispatch 上界与均衡往返均值 | 状态机选路与原因 |
| --- | --- | --- | --- | --- |
| **小批 Decode（`Qwen3-30B-A3B`，`enable_fused_mc2=0`）** | **`8` token/卡**（全组 128 token） | 单阶段发 `480 KiB`（拼齐缓冲 `512 KiB`）；AG+RS 往返发 **`960 KiB`** | Dispatch 单卡至多发 `256 KiB`（均匀扣本卡 `240 KiB`）；均衡往返均值上界 **`512 KiB`**（热点卡 Combine 随 `output_splits` 升高） | 载荷很小、瓶颈在核间同步与小包启动时延；`8 ≤ 512` 装得进通信缓冲，走 **`MC2`** |
| **大批 Prefill（`Qwen3-30B-A3B`，`enable_fused_mc2=0`）** | **`2,048` token/卡**（全组 32,768 token） | 单阶段发 `120 MiB`（拼齐缓冲 `128 MiB`）；AG+RS 往返发 **`240 MiB`** | Dispatch 单卡至多发 `64 MiB`（均匀扣本卡 `60 MiB`）；均衡往返均值上界 **`128 MiB`**（热点卡 Combine 随 `output_splits` 升高） | **`TP = 1` 时 `mc2_tokens_capacity = 512`**，未开融合且 `2,048 > 512` 切 **`ALLTOALL`** 省近半跨卡流量；若改 **`TP = 8, DP = 2, EP = 16`** 且保持单 DP 批长 `2,048`（全组总 token 由 `32,768` 降为 `4,096`，批预算 `≥ 4,096`），容量升为 `4,096` 则同批 `2,048` 仍走 **`MC2`**。若 A3（`EP=16 ≤ 32`）显式开 `enable_fused_mc2=1`（须配 W8A8 动态量化及 `w1/w2_scale_bias`），选路直接截入 **`FUSED_MC2`** |
| **大批 Prefill（满足门控的通用同维模型，配 `enable_fused_mc2=2` 开启 `CANN MegaMoe`）** | **`2,048` token/卡** | — | — | 若模型过门控且装有 `cann_ops_transformer`，改用对称内存 `symm buffer` 走 **`FUSED_MC2`**。门控要求 `[1024, 3072]` 且为 `512` 倍数，故 `Qwen3-30B-A3B`（`768`）传 `=2` 且有包时清零，在 `TP = 1` 下仍受常规 `512` 上限约束而切回 `ALLTOALL`。而通过门控并走 `MegaMoe` 的模型，在 `TP = 1` 下单卡容量上限才升至 `16,384` token（`2,048 ≤ 16,384`，走 **`FUSED_MC2`**）。若 A3 缺包或显式传 `=1`，`enable_fused_mc2` 留 `1` 并按 `EP ≤ 32` 截入旧融合 |

反过来，以昇腾 950 小集群（`world_size=4`、`top_k=8`）为例：若批长 8 token 且关融合，仍先走 **`MC2`**。若启用合格融合，即使 513 token 也先走 **`FUSED_MC2`**。只有**未命中 `FUSED_MC2`** 且批长超 `mc2_tokens_capacity`（如 513 token 关融合）时，才按 `world_size <= top_k` 静态启发式回退 **`ALLGATHER`**。源码仅静态比较这两个数，不在运行期检查选中专家实际落到几张卡上。

## 动态 `mc2_tokens_capacity` 怎样算，为什么会多跑一次 profile dummy run？

请求一步步落到 MoE 通信选路的位置见[一条请求 MoE 通信选路](one-request.md#moe-通信走-mc2-还是-allgather)（历史双机固定 128 门槛与场景 M 载荷变化已归档至[GLM-5.3-Flash 分册四](glm-5-3-flash-parallel-comm.md#跨机-ep16-专家分置mc2-与-allgather-选路场景-m-整批账与-eplb)）。在 `v0.30.0` 中，门槛已升级为在引擎初始化阶段由 `set_mc2_tokens_capacity` 按并行配置与算子上限动态计算：

$$T_{\text{cap}} = \min\!\left(\left\lceil \frac{T_{\text{max}}}{\text{TP}} \right\rceil,\; L_{\text{rank}}\right) \times \text{TP}$$

其中 $T_{\text{max}}$ 的取值分三档。若开启 `enable_prefill_mc2`，或启用 `MegaMoe` 且未命中纯 D（解码）节点判定（`_is_decode_only_node` 须同时满足 `kv_consumer` / `DecodeBenchConnector` 且开启 `recompute_scheduler_enable`），则取 `max_num_batched_tokens`。否则若有计算图捕获尺寸列表则取 `max_cudagraph_capture_size`；再否则取 `max_num_reqs * uniform_decode_query_len`。每卡上限常量 $L_{\text{rank}}$ 随算子而异：

- **常规 `MC2` 与旧 `dispatch_ffn_combine`**：$L_{\text{rank}} = 512$（例如 `TP=8` 时，单实例上限 $T_{\text{cap}} = 512 \times 8 = 4096$ token）；
- **`CANN MegaMoe`**：$L_{\text{rank}} = 16384$（`TP=8` 时理论上限高达 $16384 \times 8 = 131072$ token，借助独立对称内存 `symm buffer` 直接覆盖长上下文 Prefill 批）。

**一个隐蔽的冷启动显存保护机制**：当 `self.max_num_tokens > mc2_tokens_capacity` 时，常规最大批 `profile_run`（冷启动显存摸底试跑）通常会走 `ALLTOALL` 或 `ALLGATHER` 而触碰不到 `MC2` 缓冲（少数例外如 A3 `EP <= 32` 开 `enable_fused_mc2=1` 时最大批与门槛同走 `FUSED_MC2`）。

为此，显存摸底阶段都不回查 `max_num_tokens` 自身命中哪一档，只直接校验容量与门槛返回值：`model_runner_v1`（第一代执行器）比较 `self.max_num_tokens > mc2_tokens_capacity` 并传 `with_prefill=True`；`worker/v2/model_runner`（第二代执行器 MRV2）额外检查 `mc2_tokens_capacity is not None` 并传 `skip_attn=True, skip_eplb=True`。只要二者同时满足 `select_moe_comm_method(mc2_tokens_capacity, vllm_config)` 返回 `MC2` 或 `FUSED_MC2`，就**额外补跑一次批长为 `mc2_tokens_capacity` 的 `_dummy_run(..., is_profile=True)`**，把 MC2 / MegaMoe 运行期临时缓冲提前计入显存峰值。

## `WeightSwitchMixin`：运行期权重动态重切分

在长上下文并行（如 `PCP`，预填充上下文并行）或混合注意力/MoE 协同部署里，部分稠密投影层（典型如注意力的 `o_proj` 输出投影）面临一对尖锐矛盾：按大并行域切分能省静态高带宽显存（HBM），可前向计算又需要完整权重来做全维矩阵乘。`vllm-ascend v0.30.0` 为此抽象出 **`WeightSwitchMixin`**（`vllm_ascend/weight_switch/linear.py`）及其 `o_proj` 专用封装 **`OProjWeightSwitchMixin`**：

```wiki-diagram
file: moe-dispatch-fig-weight-switch
```

这套机制把“权重省显存”与“计算零拷贝”串成四步闭环：

1. **加载期二次切分**：`_prepare_layer_for_nested_weight_load` 在权重加载前沿目标轴（`input` 或 `output`，要求至多有 1 条既有切分轴且长度可被 `world_size` 整除）再切出 $1/N$ 本地常驻分片 `local_tensor`，同时保持该层原有前向通信组不变。
2. **显式声明量化元数据规约**：接入的量化线性方法须置 `supports_weight_switch = True`，并给出两张清单——跨卡拼接清单 `weight_switch_gather_specs`（权重本体与逐通道量化 scale）与本地复制清单 `weight_switch_repeat_specs`（各卡同值的元数据）。
3. **跨层共享内存池 + 异步拉齐**：`enable_weight_switch` 按 `(prefix, attr, device, dtype, dim, full_shape)` 复用共享 `pool` 里的同一块全量目标缓冲，避免每层私占全量显存；计算前调 `all_gather_weight` 异步发起 `all_gather_async`，与前置算子重叠。
4. **零拷贝视图切换与自动归位**：进入 `_use_full_o_proj_weights()` 后先 `wait_weight_all_gather`，再对每个属性调用 `getattr(layer, attr_name).set_(full_tensor)` 原地改指底层存储；退出 `finally` 块时立刻 `set_(local_tensor)` 切回本地分片。

## 怎样判断一层实际走了哪条路径

先看专家组。未开 EP 或 `ep_world_size == 1` 时先走 `ALLGATHER`，即使加载 LoRA 也一样。开启多卡 EP 后，LoRA 分支会选 `ALLTOALL`。再核对硬件和批长，例如 A2 的常规 MC2 路径要求每卡至多 24 个专家、`EP >= 16`，批长不超过 `mc2_tokens_capacity`。

检查 950DT 时要分开看主模型和 MTP 草稿层。即使 `enable_fused_mc2=2`，隐藏维、专家中间维和量化格式也要满足要求。若草稿量化类型不在 `A5_SUPPORT_MEGA_MOE_QUANT_TYPES` 内，选择器会回到 MC2、ALLGATHER 或 ALLTOALL。

## 通信路径与缓冲区如何匹配

常规 MC2 使用 `HCCL_BUFFSIZE`，每卡上限为 512 个 token。MegaMoe 使用 Torch 单独分配的对称内存 `symm buffer`，上限为 16,384。增大前者无法扩展后者。

权重切换也有独立的存储机制。`WeightSwitchMixin` 在跨层 `pool` 中缓存全量目标张量，`switch_weight` 用 `tensor.set_()` 切换视图，离开上下文就能把这块空间交给下一层复用。

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **A2 上开了 EP 却没走到 `MC2`** | Atlas A2 须同时满足「每卡专家数 $\le 24$、`ep_world_size >= 16`、`num_tokens <= mc2_tokens_capacity`」 | 任一不满足静默回落 `ALLGATHER`；单机 EP8 或高密度专家无法触发 `MC2` |
| **LoRA 叠加多卡 EP 走不了融合算子** | 已开 EP 且 `ep_world_size > 1` 同时挂载 LoRA 时，全局闸门②强制截入 `ALLTOALL`（未开 EP 或单卡先命中闸门①走 `ALLGATHER`） | 不报错但静默绕开 `MC2 / FUSED_MC2`；评估 LoRA 多卡吞吐时须按 `ALLTOALL` 核算 |
| **`enable_fused_mc2=1` vs `=2` 混淆与 `MiniMaxM3` 拒启** | 传 `=1` 会把 `_MEGA_MOE_SUPPORTED` 置 `False`，A3 且 `EP ≤ 32` 时可走旧 `dispatch_ffn_combine`，A5 不走融合；传 `=2` 且装有 `cann_ops_transformer` 才进入 `MegaMoe` 门控（不达标清零归 `0`，如 `Qwen3-30B-A3B` 的 `768 < 1024`） | `MiniMaxM3` 传 `=1` 或传 `=2` 缺包会在启动校验抛 `ValidationError`（内层 `AssertionError`）；稳定用 `MegaMoe` 须传 `=2`、装包并满足 `1 < EP <= 64` |
| **A5（950DT）`EP > 64` 开融合跌入旧分支** | A5 选路器未限 `EP <= 64`，但前向入口 `use_cann_megamoe()` 要求 `1 < EP <= 64` | `EP > 64` 时 `use_mega_moe=False`，运行期跌入 `FusedMC2CommImpl` 的 `else` 分支校验 `w1_scale_bias` 调 `dispatch_ffn_combine` |
| **常规 `MC2` 撞 `HCCL_BUFFSIZE` 与层级通信冲突** | 常规 `MC2` / 旧融合吃 `HCCL_BUFFSIZE`（每卡上限 `512` token）；`MegaMoe` 改走独立 `symm buffer`（上限 `16,384`）；融合 MC2 不可与 `hierarchy` 层级通信同开 | 缓冲不足报 `DispatchFFNCombine: HCCL_BUFFSIZE is too SMALL`；混开层级通信或层级总专家超 `512` 直接抛启动异常 |
| **`WeightSwitchMixin` 切分轴与重入约束** | 目标线性层至多 `1` 条既有切分轴、目标维须被 `world_size` 整除、上一轮异步 `handles` 须先 `wait` | 违背任一条即抛 `RuntimeError`；常规部署通过配置开关自动挂载 `OProjWeightSwitchMixin`，无需手工调 `switch_weight` |

## 对照源码

### 怎么开

启动 MoE 模型开启专家并行，并在 Atlas A3 / 昇腾 950（A5）上探测启用 `CANN MegaMoe`（`1 < EP <= 64`，需安装 `cann_ops_transformer` 并满足尺寸与量化门控）：

```bash
vllm serve <MoE 模型路径> \
    --tensor-parallel-size 1 \
    --data-parallel-size 16 \
    --enable-expert-parallel \
    --additional-config '{"enable_fused_mc2": 2}'
```

- **常规 EP 与 `FUSED_MC2 / MegaMoe` 门控**：
  - **A3（非 A5）门控**：无 LoRA、`hidden_size ∈ [1024, 8192]` 且被 `512` 整除、`moe_intermediate_size ∈ [1024, 3072]` 且被 `512` 整除（`Qwen3-30B-A3B` 为 `768` 不达标）；量化仅允许无量化、`w8a8`、`w4a8`、`w8a8_dynamic` 或 `w4a8_dynamic`。
  - **A5（`_is_a5_megamoe_supported_by_config`）门控**：`hidden_size ∈ {1024, 2048, 3072, 4096, 5120, 6144, 7168, 8192}`（`KimiK3` 另含 `3584`）；`2 * moe_intermediate_size ∈ {1024, 2048, 3072, 4096, 7168}`（`MiniMaxM3 / KimiK3` 另含 `6144`）；且 `ep_world_size >= 2`、`num_experts % ep_world_size == 0`、`1 <= num_top_k <= 32`。
  - **大 Prefill 常规 `MC2`**：按需开启 `enable_prefill_mc2` 并同步核算 `HCCL_BUFFSIZE`。
- **运行期权重重切分**：面向 `PCP` 等二次静态权重切分部署，对应后端经 `OProjWeightSwitchMixin` 与 `WeightSwitchConfig` 按配置开关（如 `enable_pcp_o_proj_weight_sharding`）自动接入，无需手工调用底层 `switch_weight`。

### 会报什么错

| 拦截位置 | 触发条件 | 实际报错或行为 |
|---|---|---|
| `WeightSwitchMixin._get_weight_switch_specs` | 目标线性层同时在 `input` 与 `output` 两条轴上已切分 | 抛出 `RuntimeError: Weight switching requires a linear layer with at most one pre-existing sharded axis` |
| `WeightSwitchMixin.split_tensor_for_parallel` | 切分维长度不能被并行域 `world_size` 整除 | 抛出 `RuntimeError: Cannot split tensor because the target dimension is not divisible...` |
| `WeightSwitchMixin.all_gather_weight` | 上一轮异步 `state.handles` 尚未 `wait` 就重入发起新一轮拉齐 | 抛出 `RuntimeError: Weight all-gather is still pending; wait before launching another one.` |
| `select_moe_comm_method` | 开启 LoRA、`enable_expert_parallel=True` 且 `ep_world_size > 1` | 不报错，由全局闸门静默强制切到 `MoECommType.ALLTOALL`（未开 EP 或 `ep_world_size == 1` 先走 `ALLGATHER`） |
| `parallel_state.py` / `token_dispatcher.py` | MC2 通信组未初始化，或派发参数准备阶段未提供 `expert_map` | 分别触发断言 `mc2 group is not initialized` 或 `AssertionError: expert_map is required for MC2 token dispatch.` |
| `moe_comm_method.py`（融合 `DispatchFFNCombine`） | 旧融合 MC2（或 A5 `EP > 64` 跌入 `else` 分支）的 `HCCL_BUFFSIZE` 不足、`w1_scale_bias` 缺失或 `worldSize` 超出 `(0, 768]` | 报错 `DispatchFFNCombine: HCCL_BUFFSIZE is too SMALL`、`worldSize is invalid` 或 `AssertionError`（详见 [HCCL buffer](hccl-buffer.md)） |
| `ascend_config.py` / `VllmConfig.__post_init__` | `MiniMaxM3` 归一化后 `enable_fused_mc2 == 1` 且 `is_mega_moe_supported()` 为 `False` | 常规启动外层抛 `pydantic_core.ValidationError`（`type=assertion_error`），内层含 `AssertionError: MiniMax M3 does not support enable_fused_mc2=1 (dispatch_ffn_combine)...` |
| `ascend_config.py` | 同时开启融合 MC2 与层级通信（`hierarchy`），或层级通信总专家数（`dynamic_eplb` 开启时含冗余专家）超 `512` | 抛出 `fused mc2 op cannot be used with hierarchy communication.` 或 `supports at most 512 experts` |

### 源码位置

以下编号与页首 `v0.30.0` 基线 `sources` 一一对应（跨版本演进索引见上方版本差异切片）：

- **算法参考、官方指南与推导**：大规模 MoE 专家并行 Dispatch/Combine 通算重叠背景见 DeepSeek-V3 论文 [S1]；昇腾大规模 EP 部署形态与 `MC2 / AllToAll` 角色见 `large_scale_ep.md` [S2]。文中 4 卡与 16 卡流量算例属教学设定 [A]；动态门槛 $T_{\text{cap}}$ 在 `TP=8` 下的 `4,096` / `131,072` [D] 及 `AllGather` / `AllToAll` 流量公式由源码常量直接推导 [D]。待核：不同热点偏度下 `AllToAll` 热点卡 `Combine` 实测尾延迟及 `MegaMoe` 对称内存真实占用峰值需同硬件实测 [I]。
- **四族硬件档案、融合门控与调度状态机**：`A2 / A3 / _310P / A5` 各自绑定的 `MoECommPolicy` 与 `CANN_MEGAMOE` 能力集见 `hardware_profile.py:279-383` [C3]；`MoECommType`、三档上限常量（`16384 / 512 / 512`）、`use_cann_megamoe`、`set_mc2_tokens_capacity` 及 `select_moe_comm_method` 见 `ascend_forward_context.py:27-426` [C4]；`enable_fused_mc2=2` 探测 `cann_ops_transformer`、尺寸/量化允许清单、`MiniMaxM3` 拒启断言（外层经上游 `vllm/config/vllm.py:1840-1850` 包装 [C12]）及层级通信校验见 `ascend_config.py:660-1161` [C7]。
- **四类通信实现、冷启动摸底与 `WeightSwitchMixin`**：`AllGatherCommImpl` / `MC2CommImpl` / `AlltoAllCommImpl` / `FusedMC2CommImpl` 及 `TokenDispatcherWithAll2AllV` 见 `moe_comm_method.py:211-606` [C5] 与 `token_dispatcher.py:153-645` [C6]；V1 与 V2 runner 额外补跑 `mc2_tokens_capacity` 摸底见 `model_runner_v1.py:4336-4346` [C8] 与 `worker/v2/model_runner.py:738-749` [C9]；`WeightSwitchMixin` 二次切分、共享 `pool` 零拷贝切换与 `OProjWeightSwitchMixin` 见 `weight_switch/linear.py:146-565` [C10] 与 `weight_switch/o_proj.py:13-80` [C11]。
