---
id: combine-quant-mode-2a3f7cd47997
legacyAnchors:
  一句话: 它覆盖哪一步通信量化，为什么 0 不等于关闭量化？
  为什么存在: 为什么只管 combine 不管 dispatch，和融合 MC2 是什么关系？
  开了的代价: 白名单校验与硬件支持范围
  白名单校验硬件支持范围与-glm-双机载荷算例: 专家结果回传的模式与载荷怎样核对
title: combine_quant_mode
type: param
summary: >-
  MoE MC2 combine 阶段通信量化覆盖开关：仅认整数 0/2/3/4，默认 0 表示让位给模型显式 comm_quant_mode，模型未提供时仅非 CEIL 的 W8A8MXFP 自动选 4；仅非融合 MC2CommImpl 的回传阶段消费，受硬件与驱动条件约束。
aliases:
  - MC2 combine 通信量化
  - combine 阶段通信量化模式
  - 强制 combine 量化模式
  - additional_config.combine_quant_mode
  - comm_quant_mode
chapters:
  - '14'
  - '17'
origin: seed
verified: [releases/v0.34.0]
evidence: C
updated: '2026-12-29'
relations:
  - to: expert-parallel
    kind: builds-on
    note: 改写 MC2 dispatch/combine 成对算子中 combine 回传这一半的通信量化位宽
  - to: quantization
    kind: builds-on
    note: 默认 0 表示跟随模型权重声明的 quant_type，判断覆盖对象需先明确模型量化类型
  - to: ascend-config-system
    kind: builds-on
    note: 位于 AscendConfig 顶层的严格 Literal 字段，非法整数与带引号字符串启动即报错
  - to: collective-communication
    kind: builds-on
    note: 调整 MC2 combine 的跨卡通信量化，需区分 MC2 派发/收回与普通集合通信
  - to: moe
    kind: builds-on
    note: 建立在 MoE 路由专家计算与结果加权合并之上，控制结果回传阶段的通信压缩
contradicts: []
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L691'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L687-L691'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2111-L2127'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/token_dispatcher.py#L290-L352'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_comm_method.py#L159-L175'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L78'
  - 'https://github.com/Ascend/op-plugin/blob/aed3889c79923863fc9bfb36105cd6f577508cde/docs/zh/custom_APIs/torch_npu/torch_npu-npu_moe_distribute_combine_v2.md#L257-L279'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_comm_method.py#L231-L248'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_comm_method.py#L671-L696'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/token_dispatcher.py#L168-L179'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它覆盖哪一步通信量化，为什么 0 不等于关闭量化？

`combine_quant_mode` 只改 [MoE](../concepts/moe.md) 路由专家算完后跨卡回传结果那一步（**MC2 combine**）的通信数据位宽，既不改专家权重本身的量化方式，也不改前一步把 token 派发给专家的 dispatch 通信精度。

它是 `--additional-config` 顶层的整数调优字段（默认 `0`）。在多卡 [EP（专家并行）](../concepts/expert-parallel.md) 的非融合 MC2 路径下，设为非零值会把底层 `torch_npu.npu_moe_distribute_combine_v2` 的 `comm_quant_mode` 实参强制覆盖为 `int8`（`2`）或微缩放浮点 `MXFP`（`3` / `4`），用来压缩跨卡全对全（all-to-all）回传带宽；常规部署保持默认 `0` 即可，切勿在核对下方硬件白名单前盲目填非零值。下面以 `Qwen/Qwen3-30B-A3B` 展示在非融合 MC2 下开启 `int8` 回传量化的**配置形式示例**（本工作区无 NPU 实机执行验证）：

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --additional-config '{"enable_fused_mc2": 0, "combine_quant_mode": 2}'
```

**注意：默认 `0` 的意思是「不人工覆盖」，不等于强制关闭通信量化。** combine 侧按四级优先级从高到低决定最终 `quant_mode`：

1. 用户显式配置的非零 `combine_quant_mode`（第一顺位，优先级高于模型自身声明）；
2. 模型量化方法传来的 `combine_metadata.quant.comm_quant_mode`（只要不是 `None` 就采用，包括显式的 `0`）；
3. 未提供上述值且权重为 `QuantType.W8A8MXFP`（微缩放 8 位浮点）时，若微缩放系数采用向上取整（`CEIL`），则保留 `0`，避免对已输出的 BF16 结果再做一次有损量化；其他缩放算法选 `4`；
4. 其余情况落到 `0`（通信不做额外量化）。

```python
combine_quant_mode = get_ascend_config().combine_quant_mode
if combine_quant_mode:
    quant_mode = combine_quant_mode
elif comm_quant_mode is not None:
    quant_mode = comm_quant_mode
elif quant_type == QuantType.W8A8MXFP:
    quant_mode = 0 if self.dynamic_mx_quant_scale_alg == DynamicMXQuantScaleAlg.CEIL else 4
else:
    quant_mode = 0
```

这里 `if combine_quant_mode:` 用整数真值判断，`0` 既是默认值也是关闭人工覆盖的信号，且消费者每次执行都会读取当前进程配置单例（未提供按请求动态切换接口）。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与合法值 | `additional_config["combine_quant_mode"]`，`Literal[0, 2, 3, 4] = 0` | 仅认不带引号的整数 `0 / 2 / 3 / 4`；传 `1` 或字符串 `"4"` 启动即抛 `ValueError` |
| 默认 `0` 的真实语义 | 让位给显式 `comm_quant_mode`；其为 `None` 时，仅非 `CEIL` 的 `W8A8MXFP` 选 `4`，其余选 `0` | 非 MXFP 模型可手动填非零值压缩回传，MXFP 模型也可经模型侧传 `0` 关闭 |
| 生效路径范围 | 仅非融合 `MC2CommImpl` 的 `token_combine` 读取 | 走融合 MC2（`FusedMC2CommImpl` / MegaMoe）或 AllGather 时本键完全不参与执行；dispatch 从不读它 |
| 硬件与拓扑约束 | `2`（`int8`）支持 A2（需 `hierarchy` 等条件）/ A3（`tp_world_size != 2`）/ 950DT；`3`/`4`（MXFP）仅列 950DT | Pydantic 放行合法整数不代表当前芯片支持；A2 填 `4` 会过配置校验但在算子层受限 |
| 精度与速度取舍 | 缩窄专家输出跨卡回传位宽会引入舍入误差 | 开启非零档位优化吞吐时，必须同步在业务集验证生成精度 |

## 为什么只管 combine 不管 dispatch，和融合 MC2 是什么关系？

MC2（矩阵乘与通信融合原语）是昇腾上 EP 专家并行的成对收发算子：`npu_moe_distribute_dispatch_v2` 先按路由结果把 token 发往持有对应专家的卡；专家算完后，再由 `npu_moe_distribute_combine_v2` 按路由权重收回并合并结果。两趟跨卡通信各自有独立的 `comm_quant_mode` 参数。

```wiki-diagram
file: param-combine-quant-mode
```

排查本键是否生效时，把两条边界分开看：

- **只覆盖 combine，不改 dispatch**：在 `TokenDispatcherWithMC2` 里，dispatch 方向的 `quant_mode` 由独立分支根据 `dispatch_with_quant`、芯片型号与 MXFP 条件决定，从不读取 `combine_quant_mode`。单独开放 combine 覆盖，是为了在不改权重量化的前提下构造「发与收不同位宽」的不对称组合做性能/精度对照。
- **融合 MC2 路径直接绕过本键**：只有非融合 `MC2CommImpl` 的 `token_combine` 会读取本键。一旦实际选中 `FusedMC2CommImpl`（如在支持硬件与模型上配置 `enable_fused_mc2=1/2/3`，且未因不支持或 SwiGLU 限幅退回 `0`），代码直接调用 `dispatch_ffn_combine` 或 CANN MegaMoe，完全绕过 `token_combine`。核对回传量化前，先确认实际选中的通信实现。

## 白名单校验与硬件支持范围

**配置层白名单比算子文档更严，但通过校验不代表当前芯片支持。** 字段类型钉死为 `Literal[0, 2, 3, 4]`：传入 `1` 等白名单外整数，或带引号的字符串 `"4"`，都会在启动期被 Pydantic 直接报 `ValueError` 拒收。

各模式在算子文档（Ascend `op-plugin@aed3889c`）中的语义与硬件闸门如下（上线前须对照现场 `torch_npu` / CANN 版本及 [HCCL 链路调优](../concepts/ascend-runtime-and-tuning.md#hccl-关键运行期调优aiv-直驱-roce链路-qos-与双超时机制)复核）：

| `combine_quant_mode` 值 | 算子定义含义 | 硬件与附加条件 |
| --- | --- | --- |
| `0`（默认） | 不人工覆盖：优先用模型显式 `comm_quant_mode`；其为 `None` 时，仅非 `CEIL` 的 `W8A8MXFP` 选 `4`，其余选 `0` | Atlas A2 / A3 / 950DT 均支持 |
| `2` | `int8` 通信量化 | A2 需 `comm_alg="hierarchy"`（分层集合通信算法），或设 `HCCL_INTRA_PCIE_ENABLE=1`、`HCCL_INTRA_ROCE_ENABLE=0` 且驱动 $\ge$ `25.0.RC1.1`；A3 要求 CANN 算子传入的 TP 通信域大小实参 `tp_world_size != 2`（算子另有独立 `ep_world_size`，与 vLLM `--tensor-parallel-size` 区分）；950DT 支持 |
| `3` | MXFP `E5M2` 通信量化 | 仅 950DT 在文档中列出 |
| `4` | MXFP `E4M3FN` 通信量化 | 仅 950DT 在文档中列出 |

## 专家结果回传的模式与载荷怎样核对

核对一套具体 MoE 部署的回传模式时，先确认是否走在非融合 MC2 路径上（路径见 [EP 通信选路一节](../concepts/expert-parallel.md#昇腾-moe-通信选路mc2allgather-与四族硬件策略)），再按上文四级优先级代入。以隐藏维度 `4096`、采用 W8A8 权重量化的标准 MoE 层为例（**示意**）：未显式传 `comm_quant_mode` 时，dispatch 侧走 `int8`，combine 侧默认落到模式 `0`（未额外压缩）。

对比单个 `(token, 专家)` 副本的逻辑张量载荷：未压缩 `BF16` 为 $4096 \times 2\text{ B} = 8{,}192\text{ B}$；若开启模式 `2`（按 `int8` 向量加 1 个每行 `FP32` 缩放系数估算），单个副本逻辑载荷降至 $4096 \times 1\text{ B} + 4\text{ B} = 4{,}100\text{ B}$（仅计元素与缩放系数，不含路由索引、对齐填充与通信元数据）。在 Atlas A2 上只能按上表条件评估模式 `2`，不能因 Pydantic 放行 `4` 就误以为 A2 支持 MXFP 回传。

## 对照源码

- **配置与校验**：`AscendConfig` 用 `Literal[0, 2, 3, 4]` 限定可选值 [C1][C2]。工厂对未知键的处理见 [C3]，官方参数表列出覆盖方式 [S6]。
- **通信路径**：`MC2CommImpl` 选用 `TokenDispatcherWithMC2` [C8]，通用回传入口调用 `token_combine` [C5]。派发分支独立选档 [C10]，回传分支按四级优先级处理，包含 `CEIL` 例外 [C4]。融合实现直接调用 MegaMoE 或 `dispatch_ffn_combine` [C9]。
- **硬件条件与估算**：算子硬件条件见 `op-plugin@aed3889c` 文档 [S7]；单副本字节对比为静态推导 [D]。
- **待核**：本工作区无 NPU 实机，尚无切换 `combine_quant_mode` 前后的实机时延与精度对照 [!]。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.combine_quant_mode` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["combine_quant_mode"]` |
| 所属类 | `AscendConfig` |
| 类型 | `Literal[0, 2, 3, 4]` |
| 默认表达式 | `0` |
| 定义 | `vllm_ascend/ascend_config.py:691` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

When non-zero, force the MC2 combine stage's comm quant_mode to this value (e.g. 4 = MXFP float8_e4m3 communication quantization) regardless of the model's quant_type, 0 means disabled (use the model's own quant).

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：
