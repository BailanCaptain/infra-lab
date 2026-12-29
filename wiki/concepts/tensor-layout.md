---
id: tensor-layout
title: ND 与 NZ：张量的数值没变，内存里怎样重新排列
type: concept
origin: direct
legacyAnchors:
  放到-glm-双机权重和-kv-cache-分别怎样处理: 权重与-kv-cache-布局边界及混合模型对照
  异构混合模型对照量化权重专家层与-mla-缓存各自的布局边界: 权重与-kv-cache-布局边界及混合模型对照
  常见误解: shapestridedtype打包各管什么
  生产边界与防坑速查表: 权重排布开关与版本边界核对
summary: >-
  ND 是 N-Dimension（通用行优先多维格式），NZ（FRACTAL_NZ）按块间大 N、块内小 z 的遍历形状命名；用同一张矩阵演示分块重排、补齐和地址变化，再区分
  shape、stride、dtype、量化打包与设备格式，核对 v0.34.0 昇腾权重与 KV cache 的布局边界。
aliases:
  - ND
  - NZ
  - ND NZ
  - ND和NZ
  - NZ和ND
  - N-Dimension
  - FRACTAL_NZ
  - ACL_FORMAT_ND
  - ACL_FORMAT_FRACTAL_NZ
  - ND转NZ
  - NZ格式
  - 张量布局
  - 数据排布
  - 存储格式
  - stride
  - contiguous
  - npu_format_cast
  - weight_nz_mode
  - VLLM_ASCEND_ENABLE_NZ
  - enable_kv_nz
  - 权重NZ模式
  - 权重布局开关
  - additional_config.weight_nz_mode
  - TransdataOperation
  - 分形排布
  - 内存补齐
  - 分形布局
  - NZ布局是什么
chapters:
  - '04'
order: 40
sources:
  - >-
    https://www.hiascend.com/document/detail/en/CANNCommunityEdition/910/API/ascendcopapi/docs/en/api/SIMD-API/basic_api/cube_compute_ISASI/cube_compute_fractal_intro/key_fractal_format_detailed_explanation.md
  - >-
    https://www.hiascend.com/doc_center/source/zh/canncommercial/850/devaids/atctool/atlasatc_16_0005.html
  - >-
    https://www.hiascend.com/doc_center/source/zh/CANNCommunityEdition/910/acce/ascendtb/ascendtb_01_0083.html
  - 'https://docs.pytorch.org/docs/2.14/tensor_view.html'
  - >-
    https://docs.vllm.ai/projects/ascend/en/latest/user_guide/configuration/additional_config.html
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L420-L513'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L359-L366'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L729-L776'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L477-L514'
  - >-
    vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L136-L155
  - >-
    vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L274-L290
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1445-L1475
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/multimodal.py#L57-L81'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L975-L988'
relations:
  - to: matmul-and-weights
    kind: builds-on
    note: 先认识矩阵的行列和转置，再看这些元素在物理内存中的顺序
  - to: ai-core
    kind: builds-on
    note: Cube 与片上缓冲说明为什么矩阵算子需要适配数据排布
verified: [releases/v0.34.0]
evidence: S
contradicts: []
updated: '2026-12-28'
---

## ND、NZ 是什么，名字从哪里来？

`ND` 与 `NZ` 规定的是张量元素在物理内存里的排列顺序（数值精度与物理排布彼此正交：`FP16`、`BF16`、`INT8` 都既可以按 `ND` 排，也可以按 `NZ` 排）。直观来看，硬件矩阵单元成块取数时，按整行平铺的 `ND` 需要跨行跳着拼出小块，而预先按硬件块重排的 `FRACTAL_NZ` 可以整块顺序搬入片上缓冲：

```wiki-diagram
file: tensor-layout-plate-nd-vs-nz-bento
```

- **ND 是 N-Dimension**：通用的 N 维张量格式（N 指维度数而非 batch 大小）；二维连续矩阵通常按行优先顺序存储。
- **NZ 是 `FRACTAL_NZ`（官方亦写作 `Nz`）**：分块的分形排布——块与块之间按列优先遍历（形状像大写 `N`），每块内部按行优先遍历（形状像小写 `z`）。

上图采用 `2×2` 小块作教学示意：数字还是原来的数字，改变的只是先存谁、后存谁（[量化](quantization.md)改变的是数值近似编码，布局转换只安排编码在内存中的位置）。

## 为什么矩阵算子关心数据怎样排？

**Cube** 矩阵单元成块读取操作数（路径见 [AI Core](ai-core.md)）。权重在[模型加载后处理](npu-worker-lifecycle.md)阶段长期驻留，适合一次性转好格式，把转换移出[逐层前向](request-overview.md)热路径（代价是加载期一次搬运、临时工作区与未对齐补齐空间）。同时须区分内存中权重格式、算子接口格式与片上缓冲格式三个层次：某些接口接受 `ND` 并在内部搬运转换，某些融合接口则硬性要求 `NZ`，不可由“NPU 有 Cube”外推所有张量都必须存成 `NZ`。

## 同一张矩阵怎样从 ND 变成 NZ？

沿用首图 `4×4` 矩阵（四行 `1..4`、`5..8`、`9..12`、`13..16`，`ND` 线性顺序为 `1..16`）。按 `2×2` 小块切开后，外层先沿第 1 列块向下、再转第 2 列块，块内逐行读，`NZ` 顺序变为 **`(1,2,5,6) → (9,10,13,14) → (3,4,7,8) → (11,12,15,16)`**。原矩阵第 2 行第 1 列的 `5` 在 `ND` 中排第 5 个、在 `NZ` 中排第 3 个，但其逻辑坐标未变（而转置会交换行列逻辑坐标，两者并非同一操作）。

```wiki-diagram
file: tensor-layout-intuition
```

一般地，原矩阵 $M$ 行 $N$ 列、小块 $m_0 \times n_0$，补齐后有 $M_1$ 个块行、$N_1$ 个块列，零起始逻辑坐标 $(i, j)$ 映射为四维物理索引 **$(\lfloor j / n_0 \rfloor, \lfloor i / m_0 \rfloor, i \bmod m_0, j \bmod n_0)$**（即 `(N₁, M₁, m₀, n₀)`）。

## 行列不能整除块大小，要补多少空间？

昇腾 **ATB**（Ascend Transformer Boost，昇腾大模型算子加速库）`TransdataOperation` 约定：**`FP16 / BF16`** 的块尺寸为 $m_0 = n_0 = 16$；**`INT8`** 的块尺寸为 $m_0 = 16, n_0 = 32$。取一张 $17 \times 17$ 的 `FP16` 矩阵（每元素 `2 B`）按 $16 \times 16$ 补齐：

$$M_{\text{pad}} = \lceil 17 \div 16 \rceil \times 16 = 32, \qquad N_{\text{pad}} = \lceil 17 \div 16 \rceil \times 16 = 32, \qquad \Delta = 2{,}048 - 578 = 1{,}470\text{ B}$$

| 核算项（$17 \times 17$ FP16 示意尺寸） | 算式 | 结果 |
| --- | --- | --- |
| 补齐后的行数 / 列数 | $\lceil 17 \div 16 \rceil \times 16$ | 各 **`32`** |
| 有效数据载荷 | $17 \times 17 \times 2\text{ B}$ | **`578 B`** |
| 分块后格式载荷 | $32 \times 32 \times 2\text{ B}$ | **`2,048 B`**（净增 **`1,470 B`**，放大 `3.54×`） |

该 ATB 接口将 `(batch, 块列, 补齐后的行, 块内列)` 写成四维输出；矩阵很小且边长刚越过对齐边界时补齐占比显著，因此**切勿把“NZ 契合特定算子”理解为“NZ 一定更省显存”**，且框架张量对外打印的 `shape` 可能仍显示原逻辑形状，评估真实占用需核对设备格式元数据与实际分配。

## shape、stride、dtype、打包各管什么？

这几个词描述同一个张量的不同侧面：**`shape`** 是各维的逻辑长度；**`dtype`** 是单个元素的数值编码（如 `BF16`、`INT8`、`FP32`）；**`stride`（步长）** 是普通带步长张量中某一维下标加 `1` 时在存储里跨过的元素个数。

| 操作或属性 | 直接改变什么 | 核对重点 |
| --- | --- | --- |
| `shape` / `reshape` | 怎样按逻辑维度解释元素 | 仅重解释维度（可能共享存储或触发复制），不等于转 `NZ` |
| `transpose` / `contiguous` | 交换逻辑轴、按需生成连续副本 | PyTorch 转置通常是零拷贝步长视图；`is_contiguous()` 不等于昇腾设备格式编号 |
| 量化与反量化 | 数值编码及与近似原值的映射 | 位数、`scale`、零点与分组须成套解释 |
| `INT4` 打包、`ND`/`NZ` 转换 | 半字节打包顺序与物理分块顺序 | 即使 `shape` 与 `dtype` 相同，按地址直拷（如跨实例共享权重 [RFork 布局](rfork-layout.md)）也必须保证接收方按相同设备格式解释补齐位与元数据 |

## 权重模式 0、1、2，是在哪一步作决定？

在 `v0.34.0` 主基线中，普通权重后处理统一由 `additional_config` 顶层整数字段 `weight_nz_mode`（`0 / 1 / 2`，默认 `1`）控制，旧版环境变量 `VLLM_ASCEND_ENABLE_NZ` 已退役不再读取。模式 `0` 的含义是“本入口不再调用 `NZ` 转换”（并不会把已是 `NZ` 的输入反向还原为 `ND`）：

| `weight_nz_mode`（以 Atlas A2 普通策略为例） | 量化及其他支持类型（如 `INT8` 等非半精度/非 `FP32`） | `BF16` / `FP16` 权重 | `FP32`、`meta` 或末两维含 `1` 的张量 |
| --- | --- | --- | --- |
| `0` | 原样返回 | 原样返回 | 原样返回 |
| `1`（默认） | 调用 `NZ` 转换 | 原样返回 | 原样返回 |
| `2` | 调用 `NZ` 转换 | 调用 `NZ` 转换 | 原样返回 |

判定入口 `_should_trans_nz` 先依次排除 `FP32`、`meta` 以及至少二维且末两维含 `1` 的张量返回 `False`，**之后**检查硬件档案强制策略——例如 **Atlas 300I DUO（`310P`）登记 `WeightLayoutPolicy.FORCE_NZ`**，优先级高于 `weight_nz_mode`（设 `0` 仍强制转 `NZ`）。在 A2 / A3 默认 `mode = 1` 下，加载原版 `BF16` `Qwen3-8B / 30B-A3B` 保持 `ND`，加载 `W8A8` 量化包时 `INT8` 线性层一次性转 `FRACTAL_NZ`：

```wiki-diagram
file: tensor-layout-fig-nd-nz-cube
```

## 权重与 KV cache 布局边界及混合模型对照

`maybe_trans_nz_with_scale` 先把权重和尺度一起转置。即使跳过 NZ，两者也保留转置后的视图。A5 的 `requires_2d_nz_linear_input=True` 另管输入形状。例如 GLM 视觉投影在模式 `2` 下使用未量化的 BF16 或 FP16 权重时，会将高维输入展成二维再算。

普通线性层权重、MoE 专家层权重、KV cache 布局与 KV cache 量化走**四条独立分支**：

1. **动态 W8A8 的两条路径**。普通线性层先做 `transpose(0, 1).contiguous()`，只有 `act_quant_type` 为 `int8` 时才调用 `maybe_trans_nz`，由 `weight_nz_mode` 决定是否转换。MoE 专家层为适配 `npu_grouped_matmul_swiglu_quant`，对 `w13_weight` 和 `w2_weight` 做 `transpose(1, 2).contiguous()` 后直接调用 `npu_format_cast(..., ACL_FORMAT_FRACTAL_NZ)`。设为 `0` 也挡不住这条转换。
2. **权重 `NZ` vs KV cache `NZ`（`enable_kv_nz`）与 `C8` 量化**：缓存分形由独立字段 `enable_kv_nz` 控制（仅限非稀疏 MLA 的解码节点路径）；`C8 / MXFP8` 缓存量化改变的是位宽与缩放张量（见 [KV cache 量化](kv-cache-quantization.md)）。
3. **异构混合模型对照**：对于混含线性注意力（如 KDA）、稀疏 MLA 与 MTP 投机层的异构架构，不同层的权重是否量化须按模型描述文件逐项核对，历史双机全案分层范围归档于 [GLM-5.3-Flash 昇腾运行器分册](glm-5-3-flash-ascend-runtime.md#双机-w8a8-逐层量化范围与-2058-vs-2081-gib-配方对照)。

## 权重排布开关与版本边界核对

| 边界项 | 触发条件与精确约束（`v0.34.0` 主基线） | 表现与工程处置 |
| --- | --- | --- |
| **旧环境变量 `VLLM_ASCEND_ENABLE_NZ` 已退役** | `v0.34.0` 不再读取该变量，改由 `additional_config` 顶层 `weight_nz_mode` 配置 | 改传 `--additional-config '{"weight_nz_mode": 1}'` |
| **配置层级或取值错误** | `weight_nz_mode` 放在 `additional_config` 顶层，与 `ascend_compilation_config` 平级 | 整数超出 `0 / 1 / 2` 时触发 `ValueError`，传 `null` 会先在整数类型校验处失败。层级放错时先查实际读到的配置 |
| **`310P` 强制 `FORCE_NZ` 覆盖 `mode=0`** | `Atlas 300I DUO (310P)` 判定先于 `weight_nz_mode` | `310P` 上设 `weight_nz_mode = 0` 普通权重仍强制转 `FRACTAL_NZ` |
| **睡眠模式热唤醒与首次懒加载耗时** | [睡眠模式](sleep-mode.md) `wake_up()` 存在 `FRACTAL_NZ` 守卫拦截；[昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)记录首次 `npu_format_cast(NZ)` 懒加载耗时 **`7.1618 s`**（二次仅 `0.0007 s`） | 需睡眠热唤醒时提前设 `weight_nz_mode = 0`；冷启动计时区分首次懒加载与稳态前向 |
| **强化学习（RL）自动覆写为 `0`** | 开启 `rl_config.enabled = true` 时初始化主动告警并将 `weight_nz_mode` 置 `0`（见 [RL 权重更新](vllm-ascend-for-rl.md)） | 仍须留意不走普通入口的 W8A8 专家分支 |

## 对照源码

### 怎么开与开销边界

正式入口为 `additional_config` 顶层的整数字段 `weight_nz_mode`（`0`、`1`、`2`，默认 `1`），与 `ascend_compilation_config` 平级[S5][C8]。在 `vllm serve` 启动命令中传入如下片段（Python 侧传 `additional_config={"weight_nz_mode": 1}` 给 `LLM` 或 `EngineArgs`，启动加载期生效、不支持在单条 HTTP 请求内动态切换；通用配置生命周期见 [Ascend 配置系统](ascend-config-system.md#怎么开)）：

```bash
vllm serve Qwen/Qwen3-8B --additional-config '{"weight_nz_mode": 1}'
```

模式 `2` 会把 `BF16` / `FP16` 半精度权重也纳入加载期转换，应在相同负载下实测对比启动耗时、峰值显存、稳态时延与数值精度；在 `Ascend 910B3` 真机冷启动实测中，首次 `npu_format_cast(NZ)` 懒加载耗时 `7.1618 s`、二次仅 `0.0007 s`[M12]。`v0.34.0` 开启 `rl_config.enabled` 后会自动将 `weight_nz_mode` 覆写为 `0`[C7]。

### 源码位置

- **官方文档与格式规范**：`ND` 的 N-Dimension 名称与硬件代际边界见 CANN 分形格式说明[S1]；`NZ` 的大 N、小 z 命名与分块维度顺序见 ATC 格式说明[S2]；`FP16/BF16`（`16×16`）与 `INT8`（`16×32`）对齐规则及四维输出见 ATB `TransdataOperation`[S3]；视图、`reshape` 与连续副本行为见 PyTorch Tensor Views[S4]；`weight_nz_mode` 默认 `1` 与独立字段 `enable_kv_nz` 见官方配置页[S5]。
- **普通策略、强制硬件档案与配置校验（`v0.34.0`）**：`_should_trans_nz`、`maybe_trans_nz` 与 `maybe_trans_nz_with_scale` 位于 `utils.py`[C6]；`weight_nz_mode` 顶层字段、Pydantic `0/1/2` 范围校验与 `rl_config.enabled` 自动置 `0` 位于 `ascend_config.py`[C7][C8]；`310P` 的 `WeightLayoutPolicy.FORCE_NZ` 位于 `hardware_profile.py`[C9]，A5 二维投影条件与独立的 `enable_kv_nz` 检查见 [C13][C14]。
- **动态 `W8A8` 线性层与专家层后处理（`v0.34.0`）**：线性层加载后调用 `maybe_trans_nz` 与专家层直接调用 `npu_format_cast(..., ACL_FORMAT_FRACTAL_NZ)` 均位于 `w8a8_dynamic.py`[C10][C11]。
- **真机实测与数值推导边界**：首次 `npu_format_cast(NZ)` `7.1618 s` 与二次 `0.0007 s` 懒加载耗时取自 910B3 真机冷启动归档[M12]；`2×2` 分块为教学假设[A]；坐标映射与 $17 \times 17 \to 32 \times 32$ 补齐字节量按格式规则推导[D]。待核：同负载下模式 `1` 与模式 `2` 的端到端稳态吞吐与显存峰值差异需真机对比补齐。
