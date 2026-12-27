---
id: quantized-all-reduce-config-3cc69e492011
title: quantized_all_reduce_config
type: param
origin: seed
evidence: C
summary: >-
  v0.34.0 起新增的低精度规约配置（QuantizedAllReduceConfig），折入 enable、min_numel 与 quant_dtype
  三个子键，支持 Atlas A2 默认对称 int8 规约与 Atlas A5 默认 MXFP8 AllToAll/AllGather 规约。
aliases:
  - QuantizedAllReduceConfig
  - QuantizedAllReduce
  - Mxfp8AllReduce
  - additional_config.quantized_all_reduce_config
  - quantized_all_reduce_config.enable
  - quantized_all_reduce_config.min_numel
  - quantized_all_reduce_config.quant_dtype
  - 量化 AllReduce 配置
relations:
  - to: collective-communication
    kind: builds-on
    note: TP 组内 All-Reduce 的通信原语与带宽瓶颈在那一页讲，本页聚焦 int8 与 MXFP8 量化压缩规约配置
  - to: tensor-parallel
    kind: builds-on
    note: 按设备与量化类型校检 TP 上限与组大小，默认门槛下主要由大批量 Prefill 触发
  - to: sequence-parallel
    kind: builds-on
    note: >-
      同时开启 FlashComm1 与 MoE 序列并行时会把 TP All-Reduce 换成 All-Gather / Reduce-Scatter，本开关会告警并自动关闭
  - to: ascend-config-system
    kind: builds-on
    note: 对应 QuantizedAllReduceConfig 子配置类，包含解析期硬件/TP 校验与运行期通信器挂载
verified:
  - releases/v0.30.0
updated: '2026-12-27'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 子键说明与生效门槛
  开了的代价: 代价与互斥边界
sources:
  - >-
    vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/ascend_config.py#L757
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L375-L451'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L894-L906'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L2167-L2169'
  - 'vllm-ascend@d9945916:vllm_ascend/distributed/device_communicators/npu_communicator.py#L70-L103'
  - 'vllm-ascend@d9945916:vllm_ascend/distributed/device_communicators/int8_all_reduce.py#L110-L200'
  - 'vllm-ascend@d9945916:vllm_ascend/distributed/device_communicators/mxfp8_all_reduce.py#L23-L158'
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/configuration/additional_config.md#L389-L434
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

`quantized_all_reduce_config` 的核心思路很直接：**在多卡集合通信规约（All-Reduce）的大张量传输前，把 BF16 激活压缩成 8 位低精度数据（对称 `int8` 或微缩放浮点 `MXFP8`）传输，再在接收端反量化还原回 BF16**，以减半卡间主载荷字节数、缓解高速互联（HCCS）带宽瓶颈。在多卡[张量并行（TP）](../concepts/tensor-parallel.md)中，每层注意力输出投影 `o_proj` 与前馈层 `down_proj` 等行并行线性层都要做跨卡 `All-Reduce`，大批量预填充（Prefill）阶段单次张量可达几十 MiB。

它是自 `v0.34.0` 起新增的 `--additional-config` 顶层子配置（对应 `QuantizedAllReduceConfig`，默认关闭；`v0.30.0` 与 `v0.32.0rc` 尚无此字段）。根据硬件代际自动选择默认量化后端：
- **Atlas A2 默认 `quant_dtype="int8"`**：先对齐末维逐通道最大绝对值共用缩放尺，再把 BF16 压成对称 `int8` 求和后反量化回 BF16；`min_numel` 留空时按实测标定自动选按 TP 划分的门槛（TP=2 取 `16 MiB`、TP=4 取 `32 MiB`、TP=8 取 `60 MiB`）。
- **Atlas A5（Ascend 950）默认 `quant_dtype="mxfp8"`**：按每 32 个元素一组量化为 `float8_e4m3fn` 与共享 `E8M0` 指数缩放因子，经 `AllToAll` 交换分片、反量化为 BF16 本地求和，再经 `AllGather` 拼回完整张量；`min_numel` 留空时默认取 `16,777,216` 元素（`32 MiB`）。

```bash
# Atlas A2（默认 int8，按 TP 自动选 A2 标定门槛；或显式指定 min_numel）
vllm serve /models/Qwen3-32B \
  --tensor-parallel-size 8 \
  --additional-config '{"quantized_all_reduce_config": {"enable": true}}'

# Atlas A5（默认 mxfp8，默认 min_numel = 16777216 即 32 MiB）
vllm serve /models/Qwen3-32B \
  --tensor-parallel-size 8 \
  --additional-config '{"quantized_all_reduce_config": {"enable": true, "quant_dtype": "mxfp8"}}'
```

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"quantized_all_reduce_config": {...}}'` | 默认 `enable=false`，不传时保持原输入精度的普通 `dist.all_reduce` |
| 支持硬件与默认精度 | Atlas A2 默认 `"int8"`；Atlas A5（950）默认 `"mxfp8"`（也可显式切 `"int8"`） | Atlas A3 与 310P 在构造通信器时抛 `RuntimeError`；非 A5 强选 `"mxfp8"` 在配置期直接抛 `ValueError` |
| 通信组范围与 TP 上限 | `"int8"` 要求 `tp_size <= 8`（支持 2–8 卡组）；`"mxfp8"` 要求 `TP ∈ {2, 4, 8}`（或 `TP=1` 跳过） | 超过 8 卡的非 TP 大组（如跨机 EP/MC2）不会启动失败，回退原输入精度的普通 `dist.all_reduce` |
| 默认元素门槛 `min_numel` | 默认 `None`：A2 `int8` 按 TP 取 `8,388,608` / `16,777,216` / `31,457,280`（16 / 32 / 60 MiB）；A5 `mxfp8` 取 `16,777,216`（32 MiB） | A5 显式选 `"int8"` 时因无标定表，**必须显式传入 `min_numel`**，否则启动抛 `ValueError` |
| 运行时张量契约 | 两者均要求 `bfloat16`、`ndim >= 2`、`shape[-1] >= 64`、`numel >= min_numel`；`mxfp8` 另要求 `hidden % 64 == 0` 且 `rows % world_size == 0` | 代码只看通信组与输入张量，不区分 Prefill / Decode；不满足任一条自动回退原输入精度的普通 `dist.all_reduce` |
| FlashComm1 + MoE SP 联动 | 有效启用 FlashComm1 且开启 `use_sequence_parallel_moe` 时告警并置 `enable=False` | 序列并行把 TP `All-Reduce` 换成了 `All-Gather` / `Reduce-Scatter`，启动期自动关闭本功能 |
| 版本可用性 | `v0.34.0` 起引入（`main` 延续） | 标准 `v0.30.0` 与 `v0.32.0rc` 传此键会在启动校验阶段因未知字段报错 |

## 子键说明与生效门槛

`QuantizedAllReduceConfig` 包含三个子键，均折入本页统一说明：

| 子键路径 | 类型 | 默认值 | 校验与运行时含义 |
| --- | --- | --- | --- |
| `quantized_all_reduce_config.enable` | `bool` | `False` | 是否在各 `NPUCommunicator` 实例上挂载量化规约包装器 |
| `quantized_all_reduce_config.min_numel` | `int \| None` | `None` | 启用量化规约的最小元素数（显式传 `< 1` 抛 `ValueError`）；`None` 时 A2 `int8` 按 TP 取 16 / 32 / 60 MiB，A5 `mxfp8` 取 32 MiB，A5 强选 `int8` 必须显式指定 |
| `quantized_all_reduce_config.quant_dtype` | `Literal["int8", "mxfp8"]` | A5 为 `"mxfp8"`，其余为 `"int8"` | 选择底层通信包装器：`QuantizedAllReduce`（`int8`）或 `Mxfp8AllReduce`（`mxfp8`）；非 A5 强选 `"mxfp8"` 直接抛 `ValueError` |

需要注意**配置上限**与**通信组挂载范围**的区别：解析期按 `quant_dtype` 校验 `tp_size`；而在分布式初始化时，数据并行（DP）、专家并行（EP）等所有使用 `NPUCommunicator` 的通信组都会构造对应包装器。单次 `all_reduce` 调用按以下顺序分流：
1. `world_size == 1` 直接走父类原路；组大小超出当前后端支持范围（`int8` 为 `> 8`，`mxfp8` 为非 `2/4/8`）时保持 `supported=False`，不阻塞启动，直接回退原输入精度的普通 `dist.all_reduce`。
2. 通信组受支持时，仅当输入张量同时满足 `bfloat16`、二维及以上、末维对齐与 `numel() >= min_numel`（`mxfp8` 另要求 `hidden % 64 == 0` 与行数整除组大小）才走量化路径，否则静默回退原输入精度的普通 `dist.all_reduce`（判定不区分 Prefill 与 Decode）。

## 代价与互斥边界

- **整数累加位宽与 MXFP8 算子依赖**：`int8` 路径为防止 `world_size` 张卡整数求和溢出 `[-127, 127]`，每卡量化半径按 $\lfloor 127 / \text{world\_size} \rfloor$ 收紧（TP=2 为 `63`、TP=4 为 `31`、TP=8 为 `15`），因此 `tp_size > 8` 会因有效量化台阶过少在配置期直接拒绝。`mxfp8` 路径无需全卡共享同一整数半径，但依赖 Atlas A5 硬件及配套 `torch_npu`/`CANN` 中的 `npu_dynamic_mx_quant` 与 `npu_anti_mx_quant` 算子，缺少算子会在通信器构造期抛 `RuntimeError`。
- **硬件与 FlashComm1 + MoE 序列并行拦截**：`int8` 仅放行 A2/A5（A3 与 310P 抛 `RuntimeError`），`mxfp8` 仅放行 A5。当有效启用 FlashComm1 且 `parallel_config.use_sequence_parallel_moe` 为真时，TP `All-Reduce` 已被替换为 `All-Gather` / `Reduce-Scatter`，`derive_and_validate` 会打一次性告警并将 `quantized_all_reduce_config.enable` 重置为 `False`。
- **门槛标定与 Decode 慎调建议**：默认门槛主要覆盖大批量 Prefill 张量，让小批量 Decode 留在原生 BF16。若人为调低 `min_numel`，量化、反量化及额外同步的固定开销可能超过小张量传输节省，反而拉高单步生成时延（TPOT）；尤其是 A5 `mxfp8` 尚未做分 TP 标定，下调前务必在目标负载上实测精度与时延（HCCL 链路调优见[昇腾运行期与调优](../concepts/ascend-runtime-and-tuning.md)）。

## 对照源码

- **配置类、三子键校验与 SP 互斥**：`main` 字段定义与三子键默认/校验逻辑见 `ascend_config.py#L375-L451, #L757, #L2167-L2169` [C1][C2][C4]；与 FlashComm1 + MoE 序列并行互斥自动关闭见 `ascend_config.py#L894-L906` [C3]；官方文档说明见 `additional_config.md#L389-L434` [S8]。
- **双后端通信器实现**：`npu_communicator.py#L70-L103` 按 `quant_dtype` 挂载 `QuantizedAllReduce` 或 `Mxfp8AllReduce` [C5]；`int8_all_reduce.py#L110-L200` 实现 A2 分 TP 默认门槛（16/32/60 MiB）、A2/A5 设备白名单与 `max_q = 127 // world_size` 边界 [C6]；`mxfp8_all_reduce.py#L23-L158` 实现 A5 校验、32 MiB 默认门槛、`hidden % 64 == 0` / 行整除校验及 `AllToAll -> BF16 local SUM -> AllGather` 流程 [C7]。
- **待核**：尚缺本工作区目标 NPU 实机上不同 `min_numel` 与 `int8`/`mxfp8` 的端到端 TTFT 与评测精度对照曲线 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["quantized_all_reduce_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `QuantizedAllReduceConfig` |
| 默认表达式 | `dataclasses.field(default_factory=QuantizedAllReduceConfig)` |
| 定义 | `vllm_ascend/ascend_config.py:757` [C1] |
| 版本 | main · d99459164dddfb6115d7ec6b07fe476a77706a92 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if sp_active and self.quantized_all_reduce_config.enable:
    logger.warning_once('additional_config.quantized_all_reduce_config is enabled together with FlashComm1/SP. Sequence parallelism replaces TP all-reduce with all-gather/reduce-scatter, so the int8 quantized all-reduce would never be used. Disabling quantized_all_reduce_config.')
    self.quantized_all_reduce_config = dataclasses.replace(self.quantized_all_reduce_config, enable=False)
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.quantized_all_reduce_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 无 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
