---
id: moe-fault-recovery
title: 一张卡坏了，MoE 为什么还能继续服务？
type: feature
origin: direct
summary: >-
  掉卡后要继续服务，存活卡既要绕开故障通信端点，又要装得下全部逻辑专家。用 128 个物理槽和 112 个逻辑专家算清 main 的缩容条件。
aliases:
  - MoE 容错恢复
  - MoE Fault Recovery
  - FaultToleranceConfig
  - enable_fault_tolerance
  - '--enable-fault-tolerance'
  - request_failure_policy
  - eplb_redistribute
  - mark_dead_expert_slots_inplace
  - redistribute_expert_placement
  - Rank Mask
  - dead_ranks_mask
  - 失效掩码
  - HBM UCE
  - UCE
  - 容错缩容
chapters:
  - '14'
  - '08'
order: 35
sources:
  - 'vllm-ascend@d9945916:vllm_ascend/worker/sentinel/npu_worker_sentinel.py#L104-L339'
  - 'vllm-ascend@d9945916:vllm_ascend/platform.py#L629-L659'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L745-L749'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L1096-L1103'
  - 'vllm-ascend@d9945916:vllm_ascend/worker/worker.py#L561-L611'
  - 'vllm@65ada0c4:vllm/v1/worker/sentinel/eplb_redistribute.py#L31-L140'
  - 'vllm@65ada0c4:vllm/v1/fault_tolerance/engine_core_sentinel.py#L152-L167'
  - 'vllm@65ada0c4:vllm/v1/fault_tolerance/engine_core_sentinel.py#L231-L255'
  - 'vllm@65ada0c4:vllm/v1/fault_tolerance/engine_core_sentinel.py#L469-L511'
  - 'vllm@65ada0c4:vllm/config/fault_tolerance.py#L24-L30'
  - 'vllm@65ada0c4:vllm/config/parallel.py#L626-L695'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L220-L235'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_forward_context.py#L289-L303'
  - 'vllm@65ada0c4:vllm/v1/fault_tolerance/engine_core_sentinel.py#L574-L584'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L1384-L1399'
  - 'vllm@62d4bc3c:vllm/config/fault_tolerance.py#L12-L22'
  - 'vllm@62d4bc3c:vllm/v1/worker/sentinel/eplb_redistribute.py#L31-L140'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L815-L823'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L648-L665'
  - 'vllm@65ada0c4:vllm/engine/arg_utils.py#L2453-L2461'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: eplb
    kind: builds-on
    note: 容错降级续跑依赖 EPLB 预留的冗余物理槽位与逻辑到物理专家映射表重配机制
  - to: large-scale-ep
    kind: builds-on
    note: 跨机大 EP 把专家分摊到多卡并依赖外置 DP 负载均衡，决定了单卡故障为何会波及整组集合通信
  - to: inference-capacity-and-reliability
    kind: builds-on
    note: 集群容量余量、故障域划定与积压清空核算在那一页讲，本页深入 MoE 单卡掉线时的内部降级续跑边界
  - to: npu-op-timeout-seconds-b0b26172f243
    kind: builds-on
    note: 昇腾容错模式下的 NPU 算子与 HCCL 超时联动参数配置与三层覆盖链见该参数页
contradicts: []
updated: '2026-12-28'
---

> **先核对运行版本。** `v0.34.0` 的 vLLM 已识别 `--enable-fault-tolerance`，也有 `FaultToleranceConfig` 和专家槽位重配逻辑。但配套的昇腾 Worker 在初始化时会抛 `NotImplementedError`。请在该版本关闭此开关。下面的 NPU 哨兵、超时联动与缩容配方仅适用于 `main`。

## 为什么传统大 EP 坏一张卡，整片集群就会一起停摆？

在跨机[专家并行（EP，Expert Parallel）](expert-parallel.md)集群里，混合专家（MoE）模型的路由专家被切开常驻在几十张 NPU 上，每经过一层 MoE，所有卡都要通过[集合通信](collective-communication.md)（如 `All-to-All` 派发与收回）互相交换词元（token）。平时一切顺利，可只要其中**任何一张卡**硬件掉线、驱动卡死或进程崩溃，传统推理实例立刻会撞上两道死锁：

1. **通信屏障永久挂死**：其余几十张健康卡还在等失联卡发来 `All-to-All` 数据包；如果底层昇腾集合通信库（**HCCL**）和设备算子没有统一的有限超时上限，存活节点就会无限期僵在通信屏障前，既不报错也不吐字。
2. **专家拼图缺了一块**：失联卡上原本常驻着十几甚至几十个路由专家的权重。哪怕强行把那张卡踢出通信组，只要路由器（router）为下一个词元选中了其中任何一个缺失专家，剩下的卡里根本找不到这份权重，前向计算照样无法继续。

要让 MoE 集群在少一张卡的情况下**不必停机重建整组就能降级续跑**，就必须同时拆掉这两道锁：用**有界超时 + 失效 Rank 掩码（`dead_ranks_mask`）**把失联卡摘出集合通信，再用 **[EPLB](eplb.md) 预留的冗余物理槽位**在存活卡上重新拼出完整的逻辑专家集合。

```wiki-diagram
file: moe-fault-recovery-eplb-mask
```

## 一笔守恒账：128 物理槽 vs 112 逻辑专家

能不能在掉卡后原地保住全套逻辑专家，首先不是软件技巧问题，而是一道**刚性槽位守恒不等式**。设全模型每层共有 $E_{\text{log}}$ 个逻辑专家，部署在 $W$ 张 EP 卡上，每卡分配 $S$ 个物理专家槽位（即总物理槽位 $W \cdot S = E_{\text{log}} + R$，其中 $R$ 为启动时经 `num_redundant_experts` 预留的冗余副本总数）。一旦失联 $f$ 个 EP rank，存活卡能提供的总物理槽位必须不少于全部逻辑专家数：

$$(W - f) \cdot S \ge E_{\text{log}}$$

拿一组最直观的教学示意数字手算一遍（**示意设定**：设某 MoE 层有 $E_{\text{log}} = 112$ 个逻辑专家、部署在 $W = 8$ 张 EP 卡上，每卡最多掉 $f = 1$ 个 EP rank）：

| 部署方案（示意：$E_{\text{log}} = 112$ 逻辑专家，$W = 8$ 卡） | 每卡槽数 $S$ 与总槽位 | 掉 1 张 EP 卡后存活槽位 | 能否装下全部 112 个逻辑专家？ |
| --- | --- | --- | --- |
| **有冗余预留（`R = 16`）** | $S = 16$，总槽 $8 \times 16 = \mathbf{128}$ | $7 \times 16 = \mathbf{112}$ | **满足必要容量（`112 = 112`）**：在最坏情况下（失联卡的 14 个主专家在存活卡上零副本）借出 14 个冗余槽即可全覆盖 |
| **无冗余反例（`R = 0`）** | $S = 14$，总槽 $8 \times 14 = \mathbf{112}$ | $7 \times 14 = \mathbf{98}$ | **数学上不可能（`98 < 112`）**：必缺 14 个专家，只能整组重建 |

把这套不等式落回全站标准标尺 **`Qwen3-30B-A3B`**（每层 $E_{\text{log}} = 128$ 个逻辑专家）部署在 $W = 8$ 卡上：若想扛住单卡掉线（$f = 1$），每卡槽位数必须满足 $7 S \ge 128 \implies S \ge \lceil 128/7 \rceil = 19$，而整除约束 $(128 + R) \bmod 8 = 0$ 要求总槽位是 `8` 的倍数（如 $S = 20$，对应 `num_redundant_experts = 32`、总物理槽 `160`，掉 1 卡后剩 `140 >= 128`）。还要特别注意并行耦合倍数：上游通式里挂掉 1 个数据并行（DP）进程组会同时少掉 $\text{TP} \times \text{PCP}$ 个 EP rank，但当前昇腾 NPU 容错实现**显式拒绝 `PCP > 1`**，因此昇腾线上受约束为 `PCP = 1`、每挂掉 1 个 DP 组损失 $f = \text{TP}$ 个 EP rank，核算槽位余量时须按真实 `TP` 代入。

## 故障发生后，三步怎样接力续跑？

在 `main` 的昇腾 NPU 上，开启 `--enable-fault-tolerance`（搭配外置 DP 负载均衡 `--data-parallel-external-lb`）后，系统沿三条环环相扣的防线完成单卡掉线隔离与降级恢复：

1. **有界超时发现与通信环境锁闸**：昇腾平台在 `apply_fault_tolerance_comm_settings` 阶段依据 [`npu_op_timeout_seconds`](../params/npu-op-timeout-seconds-b0b26172f243.md)（记为 $T$，默认 `60` 秒、下限 `1` 秒）统一收紧三处超时——覆写 `HCCL_EXEC_TIMEOUT = T`、`HCCL_EVENT_TIMEOUT = T + 1`，并在 `NPUWorker.init_device` 下发 `torch.npu.set_op_timeout_ms(T * 1000)`；同时强关 `TASK_QUEUE_ENABLE = 0`（防止异步任务队列卡死）并在 `TP > 1` 时置 `TORCH_HCCL_ASYNC_ERROR_HANDLING = 0`（阻止 HCCL 异步报错在哨兵接管前直接杀进程）。超时报错由昇腾 `WorkerSentinel` 与上游引擎核心哨兵 `EngineCoreSentinel` 接管，再由外部编排器向各存活引擎统一下发 `scale_down` 触发降级恢复。
2. **失效 Rank Mask 隔离通信与死亡槽位标 `-1`**：哨兵确认失联 DP/EP 边界后，更新各存活卡的失效掩码 `dead_ranks_mask`（**`0` 表示健康存活、`1` 表示失效屏蔽**），将死亡对端从后续集合通信与点对点收发名单里剔除；紧接着调用 `mark_dead_expert_slots_inplace`，将属于死亡 rank 的物理专家槽位在映射表里原地标为 `-1`，彻底切断向失联卡的专家路由。
3. **冗余槽位确定性借用重配、同步确认与在途请求处置**：`redistribute_expert_placement` 在不引入额外跨卡协商开销的前提下，确定性地从存活卡上拥有多份副本的“供体（donor）”热专家手里收回冗余槽位，重新指派给原本只驻留在失联卡上的逻辑专家，并按需在存活卡上从磁盘或共享源重装缺失的专家权重；随后经空批（dummy batch）试跑、设备同步与存活引擎状态确认，切换映射表恢复推理。故障瞬间正在执行的在途请求，则按 `FaultToleranceConfig.request_failure_policy` 决定去向：默认 `"fail"` 立即报错交由上游网关重试，设 `"recompute"` 则退回等待队列等待降级拓扑就绪后重新计算。

## 硬边界：为什么只读专家权重能续跑，KV HBM UCE 却救不回来？

看到 MoE 能扛住坏卡，最危险的误解就是以为“打开 `--enable-fault-tolerance`，任何显存故障都能无感续跑”。**决定能否原地续跑的根本分水岭，在于损坏的数据究竟是「无状态的只读权重」，还是「有状态的在线上下文（KV Cache）」**：

| 故障对象与场景 | 状态属性 | Rank Mask + 冗余槽能否原地救回？ | 正确恢复动作 |
| --- | --- | --- | --- |
| **失联卡上的 MoE 路由专家权重** | **无状态、只读、确定性** | **可以**（满足 $(W-f)S \ge E_{\text{log}}$ 且硬件支持） | 掩码屏蔽死 rank → 借冗余槽重装缺失专家权重 → 降级续跑 |
| **存活卡上的 KV Cache HBM UCE（不可纠正显存错误）** | **有状态、逐请求独有历史** | **不可以**（改专家路由掩码救不回已位翻转的 K/V 张量） | 立刻作废受污染 KV 块，触发受影响请求失败或回退从头重算；若波及设备上下文则隔离并重启该实例 |
| **共享稠密层 / 设备上下文彻底异常** | **全局共享计算底座** | **不可以** | 经哨兵隔离整套失效 DP 组或重启替代实例，由外置负载均衡摘流 |

具体到昇腾集群，槽位守恒 $(W-f)S \ge E_{\text{log}}$ 只是**必要而非充分条件**；上线前必须逐项核对 `npu_worker_sentinel.py` 与平台层的全套硬门禁：

- **Atlas A2 不支持冗余专家**：官方明确约束 Atlas A2 上 `num_redundant_experts` 必须为 `0`（见 [EPLB 硬件边界](eplb.md#最热的专家怎么办多放一份副本)），因此 Atlas A2 无法靠预留冗余物理槽位实现免缩容覆盖，仍应按完整通信域划定故障域与热备。
- **Ascend 950（A5）暂不支持容错缩容**：在 `main` 分支中，若在昇腾 950 上同时开启 `--enable-fault-tolerance`，配置校验会显式打印一次性告警 `Fault-tolerant scale-down is not supported on Ascend 950 (A5)`。
- **必须全程锁定常规 `MC2` 或 `MegaMoe`、`PCP = 1` 且满足哨兵运行时门禁**：昇腾容错缩容显式拒绝 `PCP > 1`，要求模型具备存活卡缺失权重重装能力，并要求所有可达批次（含静态图捕获档位）均选中常规 `MC2`（须保持 `enable_fused_mc2 = 0`、关闭 `mc2_comm_alg = "hierarchy"` 且具备 `npu_moe_distribute_dispatch_v2` 算子支持；旧 `enable_fused_mc2 = 1` 的 `DispatchFFNCombine` 不受支持）或已完成对称缓冲热身的 `MegaMoe`。一旦任一可达批次落回 `ALLTOALL`——注意常规 `MC2` 算子硬件上限虽然是 **`512` token/TP-rank**，但未开 `enable_prefill_mc2` 时默认捕获上限 `_get_reduced_cg_cap = min(max_num_seqs * decode_query_len, 512)` 在默认 `max_num_seqs = 256, TP = 1` 下收紧为 **`256` token/TP-rank**，超出该门槛即退回 `ALLTOALL`——缩容阶段会直接抛 `ValueError`。
- **必须搭配外置 DP 负载均衡**：上游并行配置校验要求开启 `--enable-fault-tolerance` 时必须启用外置 DP 负载均衡（显式传 `--data-parallel-external-lb` 或 `--data-parallel-rank` 触发外置模式），否则启动直接报错——外置网关负责在某个 DP 组失效后立刻摘除其 HTTP 入口流量。
- **控制进程**。`main` 要求单个 API 服务进程管理引擎，`--api-server-count` 设为 `1`。

## 怎么开：昇腾 `main` 容错部署参考配方

在支持冗余专家且包含容错链路的昇腾环境（如 Atlas A3 + `main@d9945916`）中，需要同时打开外置 DP 负载均衡、专家并行、EPLB 冗余槽位、`--enable-fault-tolerance` 与 `npu_op_timeout_seconds`（以下为 `Qwen3-30B-A3B` 单 rank 进程配置结构示意，保持 `enable_fused_mc2=0` 且关闭 `hierarchy`，未在真机故障注入实测）：

```bash
vllm serve /models/Qwen3-30B-A3B \
  --data-parallel-size 8 \
  --data-parallel-rank 0 \
  --data-parallel-external-lb \
  --enable-expert-parallel \
  --enable-eplb \
  --eplb-config '{"num_redundant_experts": 32}' \
  --max-num-batched-tokens 256 \
  --enable-fault-tolerance \
  --fault-tolerance-config '{"request_failure_policy": "recompute"}' \
  --additional-config '{"npu_op_timeout_seconds": 30}'
```

- **为什么这样配**：`128` 逻辑专家配 `32` 个冗余槽位（$8 \times 20 = 160$ 槽），保证任意掉 1 张 EP 卡后存活 `140 >= 128` 槽；`--max-num-batched-tokens 256` 将可达批次锁在默认 `max_num_seqs=256, TP=1` 推导出的 `MC2` 捕获门槛 `min(256 × 1, 512) = 256` 内（若需更大批次，单纯调大 `TP` 而不提高 $T_{\max}$ 并不会放大容量，须在 `--additional-config` 开启 `enable_prefill_mc2: true` 改用 `max_num_batched_tokens` 或提高 `max_num_seqs`/捕获上限——单卡算子上限为 `512` token/TP-rank，超过后再配合增大 `TP`——或启用完成对称缓冲热身、支持 `16,384` token/TP-rank 的 `MegaMoe`）；`npu_op_timeout_seconds: 30` 把 HCCL 执行超时锁在 `30` 秒、事件超时锁在 `31` 秒，线上切勿把该值设得小于正常长上下文单步 Prefill 耗时。

## 对照源码

### 源码位置

- `v0.34.0` 的命令行入口与 `engine_recovery_timeout_sec` 默认值 120 秒见 [C15][C16]。上游可把失效槽标为 `-1` 并重分配 [C17]。昇腾平台初始化严格配置 [C18][C19]，Worker 明确拦截该开关 [C12]。

- **昇腾 NPU 容错哨兵与超时覆盖链（`vllm-ascend@d9945916`）**：`WorkerSentinel` 对 `PCP > 1` / Ascend 950 的拦截、仅放行 `MC2`/`MegaMoe` 校验、`dead_ranks_mask`（`0` 存活 / `1` 失效）及 HBM UCE 边界见 `npu_worker_sentinel.py` [C1] 与 `ascend_forward_context.py` [C13]；`NPUPlatform.apply_fault_tolerance_comm_settings` 强制 `TASK_QUEUE_ENABLE=0`、`TP > 1` 时的 `TORCH_HCCL_ASYNC_ERROR_HANDLING=0` 与 `HCCL_EXEC_TIMEOUT` / `HCCL_EVENT_TIMEOUT` 覆盖见 `platform.py` [C2]；`npu_op_timeout_seconds` 默认 `60` 秒定义、`< 1` 拒收校验与 Ascend 950 告警见 `ascend_config.py` [C3][C4]；`NPUWorker.init_device` 下发 `torch.npu.set_op_timeout_ms` 见 `worker.py` [C5]；固定快照 `v0.34.0@4fdaeb39` 显式抛 `NotImplementedError` 见 `worker.py` [C12]。
- **上游 EPLB 槽位重配、引擎哨兵与配置校验（`vllm@65ada0c4`）**：`compute_dead_ep_ranks`、`mark_dead_expert_slots_inplace` 与 `redistribute_expert_placement` 确定性冗余槽重分配见 `eplb_redistribute.py` [C6]；`EngineCoreSentinel` 故障共识、外部编排触发 `scale_down` 与降级恢复流程见 `engine_core_sentinel.py` [C7][C8][C9][C14]；`FaultToleranceConfig`（`request_failure_policy`）与 `--enable-fault-tolerance` 强制要求 `--data-parallel-external-lb` 见 `fault_tolerance.py` 、`parallel.py` 与 `arg_utils.py` [C10][C11][C20]。
- **教学推导与待核边界**：`112` 逻辑专家 / `128` 物理槽（$8\times 16 \to 7\times 16$ vs $8\times 14 \to 7\times 14$）为教学设定与槽位守恒公式推导 [A][D]，`Qwen3-30B-A3B` 的 `128 + 32 = 160` 槽为按整除约束与 $(W-f)S \ge E_{\text{log}}$ 静态推算 [D]；真实多机 Atlas A3 集群在单卡故障注入或 HBM UCE 注入下的端到端恢复秒数与降级吞吐损耗尚缺本站真机实测 [I][!]。
