---
id: enable-mlapo-e6204d2b22cd
title: enable_mlapo
type: param
summary: >-
  控制 DeepSeek MLA / SFA 注意力前序计算是否启用融合大算子 MLAPO（aclnnMlaProlog）；取代旧环境变量 VLLM_ASCEND_ENABLE_MLAPO，默认 True，MLA 路径在 Atlas A2/A3 上受 PD 分离纯 Decode 角色与量化权重格式门控。
aliases:
  - enable_mlapo
  - MLAPO
  - aclnnMlaProlog
relations:
  - to: mla
    kind: builds-on
    note: 融合 MLA 前序投影、RMSNorm、RoPE 与 KV Cache 写入的算子总开关
  - to: ascend-config-system
    kind: builds-on
    note: AscendConfig 顶层字段及与 mlapo_keep_prefill_weights 的联动校验
  - to: v034-release-baseline
    kind: builds-on
    note: 对照 v0.34.0 发布基线，核对 enable_mlapo 的配置入口与适用条件
verified: [releases/v0.34.0]
origin: seed
evidence: C
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L720'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/utils.py#L796-L806'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/mla_v1.py#L1146-L1165'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/mla_v1.py#L1356-L1383'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/mla_v1.py#L1587-L1614'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/mla_v1.py#L3731-L3746'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_v1.py#L1014-L1015'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_v1.py#L1182-L1250'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L504-L567'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L941-L952'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它控制什么，什么时候真正生效？

`enable_mlapo` 控制 **MLA（Multi-head Latent Attention，多头潜在注意力）** 与 **SFA（稀疏快速注意力）** 在进入核心注意力计算前，是否启用融合前序大算子 **MLAPO（对应底层 `aclnnMlaProlog` 系列算子，把降维投影、RMSNorm 归一化、RoPE 旋转位置编码与 KV Cache 写入打包成单颗算子）**；该 JSON 字段已取代旧环境变量 `VLLM_ASCEND_ENABLE_MLAPO`，默认开启但仍受芯片能力、量化类型与部署角色多层门控。

## 为什么存在

DeepSeek 等 MLA 架构模型在进入核心注意力算子前，要连续执行投影、归一化、分头、位置编码与分页缓存写入等一连串碎小算子。在逐词生成（Decode）阶段，每次处理的 token 数不多但每层都要跑一遍，频繁的算子下发和全局显存（GM）中间落盘会吃掉可观的步时。

MLAPO 把这段前序链路合并到单个融合核内执行，减少中间读写与核间同步（原理见 [MLA 原理与优化](../concepts/mla.md)）。之所以仍保留开关与逐层门控，原因有二：

- **硬件能力代际差异**：在 **PD 分离**（把 Prefill 与 Decode 拆到不同实例执行，其中只承接 KV 缓存做生成的实例称为 **PD 纯 Decode 节点 / `is_kv_consumer`**）下，MLA 路径在 Atlas A2 / A3 仅对纯 Decode 实例上的特定量化权重（如 W8A8）开放 MLAPO；Atlas A5 才开放 `UNRESTRICTED_MLAPO`（放开非 PD 限制）与原生浮点权重支持（`MLAPO_NATIVE_WEIGHTS`）。
- **权重布局与特殊层约束**：开启 MLAPO 时部分权重需重排为融合前序专用格式；MLA 的草稿层和 QKV-A 合入输出门的层会关闭 MLAPO。SFA 独立选路，优先尝试 `PROLOG_V3`，4-bit **TurboQuant** 缓存不支持这两条融合路径。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["enable_mlapo"]`，默认 `True` | 无需传参即尝试启用，MLA 先检查 `enabling_mlapo()`，SFA 独立检查前序算子与权重类型 |
| MLA 在 A2 / A3 的角色门控 | 仅限 PD 纯 Decode 节点 | 须满足 `is_kv_consumer` 且非 `is_kv_producer`，普通混跑节点默认回退 |
| A5 硬件放宽 | `UNRESTRICTED_MLAPO` | 不受 PD 角色限制，非 PD 分离部署也可进入前序融合路径 |
| 支持的权重类型 | `W8A8` / `W8A8-MXFP8` / `INT8 W8A8_DYNAMIC`（A2/A3）/ 原生浮点（A5） | A2/A3 纯 BF16 等不匹配权重打印一次警告并自动将该层回退为分段路径 |
| 投机草稿层 | `runner_type == "draft"` 禁用 | 投机解码草稿模型不走 MLAPO，保持原生前序算子 |
| 显存释放联动 | `mlapo_keep_prefill_weights` | MLA 纯 D 节点满足下文释放条件时，默认释放原始 `fused_qkv_a_proj` / `q_proj` 权重省显存 |
| SFA 稀疏分支 | `PROLOG_V3` 与形状检查 | 动态 W8A8、MXFP8 等先检查 `PROLOG_V3`，此分支不受本键控制。静态 W8A8 才检查本键，MLAPO 不支持 C8（INT8 量化 KV Cache） |
| 旧环境变量 | `VLLM_ASCEND_ENABLE_MLAPO` 已退役 | `envs.py` 中已无此项，须改写进 `additional_config["enable_mlapo"]` |

## 开了的代价与常见坑

1. **PD 分离 D 节点回退 / 重算触发空权重崩溃**：MLA 在不支持 FP8 注意力的纯 Decode 节点启用 MLAPO，未启用 **DCP** 解码上下文并行或 **PCP** 分片解码，且 `max_num_batched_tokens` 不超过 `MLAPO_MAX_SUPPORTED_TOKENS`、未要求保留权重时，权重加载后会释放原始 `fused_qkv_a_proj` 和 `q_proj` 以省显存。如果请求在 D 节点触发本地 Prefill（例如并发打满发生抢占重算 `recompute` 或回退，对应上游 issue `#11882`），前向解引用已释放权重就会抛 `UndefinedTensorImpl` 崩溃。这类场景务必搭配 `"mlapo_keep_prefill_weights": true`，用少量权重显存换稳定性。
2. **「设了 `true` 却没生效」的门控回退**：`enable_mlapo=True` 只是允许门槛。在 A2 / A3 非 PD 纯 Decode 实例上，`enabling_mlapo()` 直接返回 `False` 走分段路径；A2 / A3 纯 BF16 权重会在加载后处理中打印一次警告并自动回退为分段路径；SFA C8 量化需另查 `PROLOG_V3` 的适用条件。
3. **联动参数的硬校验报错与 A/B 排障陷阱**：如果设了 `mlapo_keep_prefill_weights=true` 却把 `enable_mlapo` 设为 `false`，或者模型本身不是 DeepSeek MLA 架构，启动校验会直接抛 `ValueError`。因此，已在 D 节点开启 `mlapo_keep_prefill_weights: true` 时，若要临时关掉 `enable_mlapo` 做精度/性能 A/B 排查，**必须同时关掉 `mlapo_keep_prefill_weights`**，不能只改前者。

## 何时改用其他组合

- **PD 分离 D 节点且存在抢占重算或本地回退 Prefill**：保持 `enable_mlapo: true` 并搭配 `mlapo_keep_prefill_weights: true`。
- **排查精度对齐、投机解码或稀疏 / CP 边界异常**：临时设 `{"enable_mlapo": false}` 对比 MLA 分段路径的输出。SFA 若选中 `PROLOG_V3`，关闭本键仍会执行该融合算子；若原有配置含 `"mlapo_keep_prefill_weights": true`，须同步写为 `{"enable_mlapo": false, "mlapo_keep_prefill_weights": false}` 以免触发启动期 `ValueError`。

想同时检查 `enable_mlapo`、`mlapo_keep_prefill_weights` 与已退役的 `VLLM_ASCEND_ENABLE_MLAPO` 混用时会怎样，可以[在推理工作台中试配与校验本参数 →](#/tools?fromPage=enable-mlapo-e6204d2b22cd&knob=cfg_enable_mlapo)，并对照[昇腾附加配置体系](../concepts/ascend-config-system.md)确认退役变量边界。

## 对照源码

- **配置与联动**：字段默认值见 [C1]，`mlapo_keep_prefill_weights` 对开关与模型的校验见 [C10]。
- **MLA**：角色与硬件门控见 [C2][C9]，草稿层、输出门与量化检查见 [C3][C4]，原权重释放和纯 Decode 前序分支见 [C5][C6]。
- **SFA**：直接读取配置 [C7]，优先检查 `PROLOG_V3`，再判断静态 W8A8 能否选用 MLAPO [C8]。实际选路需结合模型与部署条件推导 [D]。
- **待核**：本工作区无 NPU 实机，暂无 DeepSeek MLA / SFA 多机开启前后的端到端 TPOT 实测数据 [!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["enable_mlapo"]` |
| 所属类 | `AscendConfig` |
| 类型 | `bool` |
| 默认表达式 | `True` |
| 定义 | `vllm_ascend/ascend_config.py:720` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.mlapo_keep_prefill_weights:
    if not self.enable_mlapo:
        raise ValueError('mlapo_keep_prefill_weights=True requires enable_mlapo=True. The prefill weights are only freed when MLAPO is enabled.')
    if vc.model_config is None or not vc.model_config.is_deepseek_mla:
        raise ValueError('mlapo_keep_prefill_weights=True is only supported for MLA models (e.g., DeepSeek). The prefill weights are only freed by MLAPO in the MLA attention path.')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.enable_mlapo` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
