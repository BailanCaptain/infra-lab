---
id: model-runner-v2
title: Model Runner V2：固定请求行、常驻设备缓冲与并行分工
type: concept
legacyAnchors:
  pcp-与-eplb-如何在-mrv2-中边界清晰地集成: PCP 与 EPLB 如何配合？
  特性门控旧变量冲突与跨版升级核对: 特性门控与配置排查
  执行器架构: 为什么把请求状态与本步输入分开
  为什么需要从-mrv1-演进到-mrv2: 为什么把请求状态与本步输入分开
  四版本演进从-v0300-可选v0320rc-默认到-v0340-彻底统一: 启动配方与日志核验
  v0300-按需开启-vs-main-彻底统一: 启动配方与日志核验
  怎么开与如何核验: 启动配方与日志核验
  常见误解: 特性门控与配置排查
  生产边界与防坑速查表: 特性门控与配置排查
  源码位置: 对照源码
summary: >-
  Model Runner V2 把长期保存的请求记录和每步变化的输入分开。请求有固定行号，设备按本步索引收集所需数据，注意力、采样和并行逻辑各自维护对应状态。
aliases:
  - MRV2
  - NPUModelRunnerV2
  - idx_mapping
  - AscendInputBuffers
  - AscendRequestState
  - AscendPCPManager
  - AscendEPLBController
  - AscendInputBatch
  - VLLM_USE_V2_MODEL_RUNNER
chapters:
  - '03'
order: 42
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L682-L698'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L163-L180'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L275-L318'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1826-L1937'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L2216-L2279'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/states.py#L9-L125'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L974-L1086'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/input_batch.py#L29-L83'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/states.py#L24-L48'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/block_table.py#L29-L127'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/pcp_manager.py#L50-L230'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/eplb.py#L36-L128'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/pcp_manager.py#L362-L387'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L110-L120'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1269-L1347'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/attn_utils.py#L895-L948'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/attn_utils.py#L1505-L1525'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_states/diffusion_gemma.py#L10-L25'
  - 'vllm@62d4bc3c:vllm/platforms/interface.py#L1476-L1491'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: npu-model-runner
    kind: variant-of
    note: 同一个执行器的两次调用与选行算例见该页，这里按状态寿命拆开看
  - to: prepare-inputs-flow
    kind: builds-on
    note: 从请求映射推到输入与槽位的完整手算见该页
  - to: async-scheduling
    kind: builds-on
    note: 回拷与下一步排班重叠时，区分乐观进度与设备实际进度
  - to: context-parallel
    kind: builds-on
    note: 理解 PCP 预填充上下文并行的序列切分原理后，回看本页的 AscendPCPManager 局部与全局批映射
  - to: eplb
    kind: builds-on
    note: 专家负载均衡的策略与权重搬迁参数见该页
contradicts: []
updated: "2026-12-28"
---

假设请求 A 住第 7 行、C 住第 2 行。下一步先算 C 再算 A，需要把两条请求的历史互换吗？只要把行映射写成 `[2, 7]`，就能按新顺序收集输入。A 仍在第 7 行追加新词。这就是[每张卡上的执行器](npu-model-runner.md)能把长历史和短步长分开处理的原因。

在 `releases/v0.34.0`，Model Runner V2 是昇腾生成请求唯一的默认执行架构。`NPUWorker._make_model_runner` 直接创建 `vllm_ascend/worker/v2/model_runner.py` 的 `NPUModelRunner`，由上游 `vllm/v1/worker/gpu/model_runner.py` 的 `GPUModelRunner` 编排一次前向与采样。纯多模态编码器服务单独创建 `MMEncoderModelRunner`。

## 为什么把请求状态与本步输入分开？

设 Qwen3-8B 用四卡张量并行，四条请求各生成一步，每卡都要处理四个输入位置。设想单体实现把每帧输入都在主机上拼好再传到设备。即便四个词都来自刚才的采样，也要等主机拿到编号才能开下一步。常驻缓冲让设备直接取上一步结果。主机仍然负责发送行映射、边界和新增数据。

```wiki-diagram
file: mrv2-fig-v1-vs-v2
```

| 对象 | 跨步保留什么 | 换序时做什么 |
| --- | --- | --- |
| `AscendRequestState` | 历史词、已算进度、上次采样与草稿 | 按请求 ID 取固定行 |
| `AscendBlockTables` | 各组块号 | 提交增量，按本步映射收集并算槽位 |
| `AscendInputBuffers` | 编号、位置与长度的设备存储 | 刷新有效区，`AscendInputBatch` 引用本步切片 |
| `ExecuteModelState` | 仅跨越一次前向与采样 | 保存隐藏向量和批次，采样取走后清空 |

历史词表使用 `StagedWriteTensor` 分批写入。未要求稠密设备表时可借统一虚拟寻址（UVA，设备直读锁页主机内存）访问主机存储。可寻址不等于访问免费。KV 数据另有物理池，全注意力和滑动窗口共池需通过 `can_share_full_and_sliding_kv_cache` 的规格检查，KV 传输还要满足 2 MiB 基址对齐。

## 常驻设备缓冲与异步调度怎样配合？

MRV2 能压低每步 CPU 准备耗时并配合 [ACL Graph](acl-graph.md) 录图回放，关键在 `AscendInputBuffers` 的“启动预分配、步内就地切片”机制。上游基类 `InputBuffers` 在启动期一次性在设备侧分配好最大容量张量，包括 `input_ids`（长 `max_num_tokens`）、`positions`、`is_padding`、`query_start_loc`、`seq_lens` 与 `dcp_local_seq_lens`。每步不再重新分配显存，只需更新 CPU 侧序列长度、异步搬入映射索引并由设备核就地填好有效区间；满足图门控时即可沿固定显存地址回放（常驻缓冲与 Host 下发流水的配合见[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。

这里有三处容易混淆的边界。

- **为 FIA `FULL` 图模式预留补齐边界格**：`AscendInputBuffers` 释放基类长度为 `max_num_reqs + 1` 的 `query_start_loc`，重分配为 `max_num_reqs + 2`。多出的 1 格专门给昇腾融合推理注意力算子（**FIA**）在整图（`FULL`）尾端补齐边界时使用，确保不越界。
- **共享内存 CPU 视图桥接注意力后端**：当前昇腾注意力元数据构造仍需在 CPU 读取序列长度与已算 token 数。`AscendInputBuffers` 分配 `seq_lens_cpu` 并以 `.numpy()` 暴露共享底层内存的 `seq_lens_np`（每步由 `_update_seq_lens_cpu` 刷新）；`AscendRequestState` 则用 `torch.from_numpy` 包装 `num_computed_tokens_np` 成 CPU 张量视图，免去同一份计数在 NumPy 与 Tensor 之间二次复制。
- **与[异步调度](async-scheduling.md)协同**。设备还在回传结果时，CPU 已能准备下一步索引。主机乐观计数可能高于拒绝草稿后的真实进度，不能用它替代设备计数。缓冲占用按容量预留，吞吐改善要用同一负载测量。

`model_states/` 负责模型差异。例如 `diffusion_gemma` 使用上游输入准备逻辑，边界切回 `max_num_reqs + 1`。多留一格是普通 FIA 虚拟请求路径的需要。

## PCP 与 EPLB 如何配合？

预填充上下文并行（PCP）要把一条长提示词分给多张卡。专家负载均衡（EPLB）关注哪些专家过忙。两者分别改变本卡处理的输入和专家权重的放置。

```wiki-diagram
file: mrv2-fig-pcp-eplb
```

1. **PCP 维护局部与全局行序。** `pcp_manager.py` 中的 `AscendPCPManager` 切分批次，`AscendPCPAttentionContext.for_attention_group` 提供各注意力组的视图，`set_speculator` 关联草拟器。末段采样前恢复隐藏向量，非末段接收采样结果时也沿用全局批。
2. **EPLB 维护专家布局。** `AscendEPLBController` 根据阶段选择要记录的负载（动态模式经全组一致性协商选用 HIXL 直连或回退 Gloo 异步搬运，静态模式从 `expert_placement_path` 加载快照，详见 [EPLB 一轮循环与静态放置](eplb.md#一轮循环怎么走数算搬)）。开关是 `--enable-eplb`。

## 启动配方与日志核验

以下为四卡 MoE 示意配置，假设设备容量满足模型加载与图捕获。显存水位 0.85 是试验起点。

```bash
vllm serve /path/to/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --enable-eplb \
  --gpu-memory-utilization 0.85 \
  --additional-config '{"eplb_config":{"load_collection_phase":"decode"}}'
```

核对启动日志中的并行规模、EPLB 参数警告及服务就绪信息。若要定位运行器，直接检查 `_make_model_runner` 与 `prepare_inputs` 调用栈。若旧脚本仍传入环境变量 `VLLM_USE_V2_MODEL_RUNNER`，取值为 `1` 会打印多余告警，设为其他值会直接触发 `ValueError`，升级后应直接删除该变量。

## 特性门控与配置排查

| 配置 | 启动时要核对的约束 |
| --- | --- |
| PCP 大于 1 | 不支持编码器解码器模型、LoRA 或纯 `FULL`。投机方法限 `mtp`、`eagle3`、`dspark`、`dflash` |
| `additional_config.eplb_config` | `_V2_EPLB_CONFIG_FIELDS` 只接收 `load_collection_phase`、`mode`、`expert_placement_path` 与 `stair_config`。未知项告警并忽略，嵌套字段另查 |
| 动态 EPLB | 显式通信器限 `torch_gloo` 或 `hixl`，同步配置会改成异步 |
| 静态 EPLB | 启用时必须提供放置文件。检查权重加载格式，EPLB 与弹性专家并行互斥 |

## 对照源码

- 构造与常驻缓冲见 [C1][C2][C3]，上游请求更新、采样与存储见 [C4][C5][C6]。
- 行索引与设备槽位见 [C7][C10]。两处共享视图分别在 `input_batch.py` 与 `states.py`（来源 8–9）。PCP 与 EPLB 的执行入口见 [C11][C12]，并行约束和字段校验见 `validate_config` 及平台配置检查（来源 13–15）。
- 四卡四词和固定行号是示意 [A]。按映射换序无需搬动整段历史 [D]。本站没有同配置下逐帧拷贝与常驻缓冲在 910B3 上的端到端对比实测 [I]。
