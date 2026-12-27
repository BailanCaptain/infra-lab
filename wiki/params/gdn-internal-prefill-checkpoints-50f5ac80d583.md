---
id: gdn-internal-prefill-checkpoints-50f5ac80d583
title: gdn_internal_prefill_checkpoints
type: param
origin: seed
evidence: C
summary: >-
  v0.34.0 新增的 GDN Prefill 内部检查点开关（默认 false）：随默认前缀缓存对齐按 64 token 导出中间递推状态；当前 main 因上游字段迁离 MambaSpec，达能力门槛层开启触发 ValueError。
aliases:
  - additional_config.gdn_internal_prefill_checkpoints
  - GDN 内部检查点
  - GDN Prefill Checkpoints
relations:
  - to: linear-attention
    kind: builds-on
    note: 线性注意力按递推状态推进历史上下文，中间块缺少快照时无法像标准 KV 那样任意块边界复用前缀
  - to: paged-attention
    kind: builds-on
    note: 导出的块起点递推状态按 64 token 对齐交给前缀缓存规划器复用，减少长提示重复重算
  - to: ascend-config-system
    kind: builds-on
    note: 作为 AscendConfig 顶层布尔键配置，不满足层能力门槛时在层初始化阶段静默保持关闭
verified:
  - releases/v0.30.0
updated: '2026-12-27'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 64-token 检查点导出与生效门槛
  开了的代价: 代价与互斥边界
sources:
  - >-
    vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/ascend_config.py#L772
  - 'vllm-ascend@d9945916:vllm_ascend/ops/gdn_checkpoint.py#L11-L112'
  - 'vllm-ascend@d9945916:vllm_ascend/attention/gdn.py#L628-L638'
  - 'vllm-ascend@d9945916:vllm_ascend/attention/gdn.py#L1064-L1098'
  - 'vllm-ascend@d9945916:vllm_ascend/attention/gdn_attn_builder.py#L425-L438'
  - 'vllm-ascend@d9945916:vllm_ascend/patch/worker/patch_qwen3_5.py#L418-L426'
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/configuration/additional_config.md#L435-L464
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

**它的作用是在长提示词预填充（Prefill）算到中途时按固定间隔存下层状态快照，下次新请求命中前面那段提示词时就能直接从快照处接着算，不用从头重推。** 在 Qwen3-Next 等含门控增量网络（Gated DeltaNet，简称 GDN，递推机制见[线性注意力中的 GDN 与 KDA 递推](../concepts/linear-attention.md#四代递推规则演化从纯累加串味到-gated-deltanet-与-kda)）的混合架构模型里，线性注意力层把历史上下文压缩成固定大小的递推状态矩阵；默认的融合 Prefill 算子一趟只保留序列末尾的终态，一旦后续请求只命中前半段公共前缀，就会因为缺少中间块起点状态而被迫从头重算。

`gdn_internal_prefill_checkpoints` 是自 `v0.34.0` 起在 `--additional-config` 顶层提供的可选布尔开关（默认 `false`；`v0.30.0` 与 `v0.32.0rc` 尚无此字段）。在 `v0.34.0`（`4fdaeb39` + `vllm@62d4bc3c`）中，`--mamba-cache-mode` 已废弃无效（`"all"` 模式早在 `v0.32.0rc` 移除），`mamba_cache_mode` 改为直接跟随默认开启的 `--enable-prefix-caching` 自动取 `"align"`，无需手动传 `--mamba-cache-mode align`。

**注意当前 `main` 组合（`vllm-ascend@d9945916` + `vllm@65ada0c4`）存在上游接口断链**：上游 `vllm` 已把 `num_prefill_checkpoint_blocks` 从 `MambaSpec` 迁入管理器配置并彻底移除 `--mamba-cache-mode`，而昇腾侧 `ops/gdn_checkpoint.py#L33-L52` 仍检查 `MambaSpec`，导致在当前 `main` 快照上只要有层通过能力门槛（`bfloat16`、`128×128` 头维、`PCP==1`、`align` 且未开微批流水 `use_ubatching`）就会触发 `ValueError`（仅 `v0.34.0` 配套快照可正常启用）。

在 `v0.34.0` 上开启后须分清两件不同的运行时动作：

1. 通过层能力校验且具备导出能力的 GDN 层（`_ascend_internal_checkpoint_enabled and _exports_checkpoints`），在非投机 Prefill 分支上会**始终改走检查点版 Triton 递推算子** `run_gdn_checkpoint_prefill`（包括缓存命中后不产生新检查点的尾段，以保持冷请求与命中尾段的数值递推一致）。
2. **只有当本步 `metadata.checkpoint` 非空时**，才会向预留的 `FP32` 工作区写出并额外导出 `64` token 边界（`GDN_CHECKPOINT_ALIGNMENT = 64`）上的中间递推状态与短卷积窗口（GDN 与二维递推状态配对维护的局部因果 Conv1D 缓存）：

```bash
# 适用于 v0.34.0（4fdaeb39 + vllm@62d4bc3c）；默认开启前缀缓存即自动驱动 align，无需 --mamba-cache-mode
vllm serve /models/Qwen3-Next-80B-A3B \
  --tensor-parallel-size 4 \
  --additional-config '{"gdn_internal_prefill_checkpoints": true}'
```

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口与算子选路 | `--additional-config '{"gdn_internal_prefill_checkpoints": true}'`（默认 `false`） | 通过校验的层在该 Prefill 分支统一改走检查点版 Triton 递推（含无新检查点的命中尾段） |
| 检查点对齐与导出条件 | `GDN_CHECKPOINT_ALIGNMENT = 64` tokens；判据 `metadata.checkpoint is not None` | 规划器按 `64` token 边界对齐；仅本步 `metadata.checkpoint` 非空时才写出工作区并导出中间递推状态与卷积窗口 |
| 必需运行条件 | `mamba_cache_mode == "align"`（`v0.34.0` 由默认前缀缓存自动驱动）、`dtype == bfloat16`、`PCP == 1`、未开 `use_ubatching` | 任一条件不满足时 `initialize_gdn_checkpoints` 直接提前返回，保持原切分回退策略 |
| 必需模型头维 | `head_k_dim == 128` 且 `head_v_dim == 128` | 非 `128 × 128` 头维的线性注意力层自动跳过，不虚报导出能力 |
| 上游 vLLM 依赖 | `MambaSpec` 须包含 `num_prefill_checkpoint_blocks`（vLLM PR #60050） | 配套 `v0.34.0`（`vllm@62d4bc3c`）满足；当前 `main`（`vllm@65ada0c4`）已将该字段迁离 `MambaSpec`，达能力门槛层（`bfloat16`、`128×128`、`PCP==1`、`align` 且未开 `use_ubatching`）初始化即抛 `ValueError` |
| 边界回退场景 | 启用 `kv_transfer_config`（P/D 分离）或无前瞻哈希的旧式 EAGLE 丢块（早期 EAGLE 投机因不提前算块哈希会在验证失败后丢弃缓存块） | 打印单次警告并回退常规 Prefill 调度，避免跨实例或投机边界不一致 |
| 版本可用性 | `v0.34.0` 可用；`main`（`d9945916`）字段保留但与 `vllm@65ada0c4` 断链 | `v0.30.0` / `v0.32.0rc` 传此键因未知字段报错；当前 `main` 达能力门槛层开启会因 `MambaSpec` 校验抛 `ValueError` |

## 64-token 检查点导出与生效门槛

这套机制在三个不同时点分别把关：

- **层初始化能力校验**：`initialize_gdn_checkpoints(layer)` 要求本开关为 `true`，且同时满足 `mamba_cache_mode == "align"`、`prefill_context_parallel_size == 1`、模型精度 `torch.bfloat16`、未开启微批流水 `use_ubatching`、头维 `head_k_dim == head_v_dim == 128`，以及不存在 `kv_transfer_config` 或旧式 EAGLE 丢块冲突。全部通过后，代码才将 `layer._ascend_internal_checkpoint_enabled` 置真并挂载 `MambaPrefillCheckpointExporter`。
- **单步前向有无导出计划的分工**：层能力开启后，该非投机 Prefill 分支固定调用 `run_gdn_checkpoint_prefill` 运行 Triton 检查点核；若本步请求（例如已命中前缀后的短尾段）没有新检查点计划（`metadata.checkpoint is None`），算子传入空缓冲区只算输出与末态，只有 `metadata.checkpoint` 非空时才写入中间块状态并触发 `_checkpoint_exporter.export` 导出递推矩阵与卷积尾窗。
- **跨层顺序复用 `FP32` 工作区**：在启动期显存压测（Profiling）阶段，`ensure_gdn_checkpoint_workspace` 预分配形状为 `(max_num_seqs, num_v_heads // tp_size, 128, 128)` 的 `float32` 临时缓冲；同一 `VllmConfig` 下形状相同的各 GDN 层在单流上顺序复用同一块工作区，不随层数累加，并直接计入可用 KV 预算扣减以防运行期显存溢出（OOM）。

## 代价与互斥边界

- **AscendC `FwdH` 切 Triton 算子的单趟算力权衡**：开启后 Prefill 主递推从融合 AscendC `FwdH` 切换到带中间快照写出的 Triton 分块核。在长公共前缀频繁命中的多轮对话或智能体（Agent）场景能省掉大段重复 Prefill；但在几乎零前缀复用的纯随机短请求负载下，只会多出算子切换与快照导出开销，应保持默认 `false`。
- **FP32 工作区显存占用**：虽然同流各 GDN 层共享同一块 `float32` 工作区，但它的第一维与最大并发序列数 `max_num_seqs` 成正比——单槽位即占 `(num_v_heads / TP) × 128 × 128 × 4` 字节（示意：若每卡 `num_v_heads / TP = 8`，单槽位为 $8 \times 64\text{ KiB} = 512\text{ KiB}$，当 `max_num_seqs = 256` 时整块工作区占 `128 MiB`）。若把 `--max-num-seqs` 盲目拉得很大，这块工作区会直接挤占可用于分配 KV 块的显存预算。
- **P/D 分离下自动失效**：由于昇腾侧连接器切分规则与上游 Worker 检查点规划器的页边界未做统一对齐，只要配置了 `--kv-transfer-config`，源码都会主动告警并退回原有调度。

## 对照源码

- **配置定义与初始化门槛**：`main` 字段定义见 `ascend_config.py#L772` [C1]；层能力校验（`align`/`PCP==1`/`BF16`/`128` 头维/vLLM PR #60050）、P/D 分离告警回退、`FP32` 工作区分配及 `metadata.checkpoint` 导出条件见 `ops/gdn_checkpoint.py#L11-L112` [C2]。
- **注意力与补丁挂载点**：`attention/gdn.py#L628-L638, #L1064-L1098` 在 Profiling 期分配工作区并在非投机 Prefill 统一调用 `run_gdn_checkpoint_prefill` [C3][C4]；`attention/gdn_attn_builder.py#L425-L438` 校验全层能力 [C5]；`patch/worker/patch_qwen3_5.py#L418-L426` 触发初始化 [C6]；官方启用说明见 `additional_config.md#L435-L464` [S7]；单槽位字节算式由工作区形状直接推导 [D]。
- **待核**：尚缺 Qwen3-Next 混合模型在高/低前缀命中率两档流量下开闭本开关的首字时延（TTFT）收益拐点实测 [!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["gdn_internal_prefill_checkpoints"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:772` [C1] |
| 版本 | main · d99459164dddfb6115d7ec6b07fe476a77706a92 |

字段注释：

This switches the prefill recurrence; keep opt-in until cold/cache-hit numerical equivalence and performance are qualified on supported NPUs.

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.gdn_internal_prefill_checkpoints` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 无 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
