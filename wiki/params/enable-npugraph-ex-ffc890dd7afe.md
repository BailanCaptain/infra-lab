---
id: enable-npugraph-ex-ffc890dd7afe
title: enable_npugraph_ex
type: param
summary: >-
  控制图编译后端是否启用 NPUGraphEx（npugraph_ex）对 PyTorch FX 计算图做图级优化并与 ACLGraph 协同；默认 True，在 v0.30.0 / v0.32.0rc 的 PIECEWISE / FULL_AND_PIECEWISE 下会被静默清零，v0.34.0 / main 改为分段图保留，仅 NONE、不支持硬件或可断图下置 False。
aliases:
  - AscendCompilationConfig.enable_npugraph_ex
relations:
  - to: npugraph-ex
    kind: builds-on
    note: 开关昇腾 FX 图优化后端 npugraph_ex 的主配置项
  - to: acl-graph
    kind: builds-on
    note: 在 ACLGraph 捕获前完成算子图级优化；v0.30.0 / v0.32.0rc 分段模式自动停用，v0.34.0 / main 分段模式改为保留
verified:
  - releases/v0.30.0
origin: seed
evidence: C
updated: '2026-12-02'
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L122'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L149-L169'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1306-L1352'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/compiler_interface.py#L128-L253'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/compiler_interface.py#L266-L337'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L246-L273'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/graph_mode.md#L124-L178'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它控制什么，和 ACLGraph 是什么关系？

`enable_npugraph_ex` 控制是否在图编译阶段启用昇腾增强图优化后端 **`npugraph_ex`**（在 PyTorch **FX 计算图**——把模型前向追踪出来的算子调用依赖图——上做图级融合与下沉），并与下游 **ACLGraph（昇腾静态计算图录播）** 协同回放；它默认 `True`，在 `v0.30.0` / `v0.32.0rc` 中同时是 `enable_static_kernel` 与 `enable_super_kernel` 的必选底座（`v0.34.0` / `main` 已移除 `static <= npugraph_ex` 配置期断言，并改为在普通分段图模式下保留本开关）。

## 为什么存在

单靠 [ACL 图捕获与回放](../concepts/acl-graph.md) 只能把主机侧的算子发射序列原样录成一张静态任务图，不能把图里相邻的零碎算子合起来重写；反过来，完全关闭图编译只跑 **Eager（逐算子即时执行）**，又会让 Decode 阶段被主机下发延迟拖垮。

`vllm-ascend` 因此在 Dynamo FX 追踪图与 ACLGraph 捕获之间插入一层图编译桥（机制见 [npugraph_ex 编译器](../concepts/npugraph-ex.md)），并按运行模式分为三条路径：

- **常规图编译且 `enable_npugraph_ex=True`**：`AscendCompiler.compile()` 走 `npugraph_ex_compile()`（未装 `npugraph_ex` 包时回退到 `torchair` 的 `reduce-overhead` 后端），统一设 `force_eager=True`（通知图优化后端在 FX 优化后按单算子执行流交给下游 ACLGraph 捕获，而不是编译 GE 静态整图——与命令行 `--enforce-eager` 禁用图编译不同）与 `inplace_pass=False`，并为静态核（Static Kernel）与超核（Super Kernel）打开编译期通道。
- **常规图编译且 `enable_npugraph_ex=False`**：改走 `fusion_pass_compile()`，只用本地 `GraphFusionPassManager`（如 `fuse_norm_quant`、`fuse_qknorm_rope`）做 Python 层 FX 模式替换后返回，不进入 `npugraph_ex` / `torchair` 后端编译流。
- **`v0.34.0` / `main` 可断图（breakable cudagraph，指允许在控制流或动态子图处分段断开、只录播其余片段的图捕获模式）**：直接**跳过模型编译阶段**（既不走 `npugraph_ex_compile()` 也不走 `fusion_pass_compile()`），平台在校验阶段将 `enable_npugraph_ex` 置为 `False`，仅由 Worker 在图捕获预热期单独通过 `static_kernel.py` 编译静态核。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["ascend_compilation_config"]["enable_npugraph_ex"]`，默认 `True` | 图模式为全图且硬件支持时无需传参即自动生效 |
| 生效前提 | `v0.30.0` / `v0.32.0rc` 仅 `FULL` / `FULL_DECODE_ONLY`；`v0.34.0` / `main` 扩至普通 `PIECEWISE` / `FULL_AND_PIECEWISE` | 整图路径清空 `splitting_ops`；`v0.34.0+` 普通分段图也保留逐段 `npugraph_ex` 编译优化 |
| 自动清零的图模式 | `v0.30.0` / `v0.32.0rc`：`PIECEWISE`、`FULL_AND_PIECEWISE`、`NONE`；`v0.34.0` / `main`：仅 `NONE` 或可断图（breakable cudagraph） | `v0.30.0` / `v0.32.0rc` 会在分段模式把三级开关全写回 `False`；`v0.34.0+` 普通分段图不再清零 |
| 硬件能力限制 | `HardwareCapability.NPUGRAPH_EX` | Atlas 300I DUO（310P）等不支持硬件打印警告并自动关闭 |
| 下游开关依赖 | `v0.30.0` / `v0.32.0rc` 强制 `super <= static <= npugraph_ex`；`v0.34.0` / `main` 移除 `static <= npugraph_ex` 配置期断言 | 旧两版设 `static=True, ex=False` 直接断言失败；`v0.34.0+` 仅保留 `super <= static` 断言，允许预热期独立编静态核 |
| 关闭时的回退路径 | 常规图编译走 `fusion_pass_compile()`；`v0.34.0+` 可断图直接跳过模型编译 | 常规路径仍执行本地 FX 融合 Pass；可断图跳过整段模型编译，静态核改由 Worker 在图预热期独立编译 |
| Triton 图缓存例外 | 含 `triton_kernel_wrapper` 的子图 | 自动跳过落盘缓存，防止多进程读入失效的进程内 Triton 核索引 |
| 缓存哈希因子 | `torch_npu` 版本与三级图编译开关 | 切换本开关会改变缓存键，触发首次冷启动重编 |

## 开了的代价与常见坑

1. **图模式不匹配导致的静默失效（分版本差异）**：在 **`v0.30.0` / `v0.32.0rc`** 下，高频踩坑是用户在 JSON 中写了 `"enable_npugraph_ex": true`，却跑在默认 `FULL_AND_PIECEWISE`、`PIECEWISE` 或 `--enforce-eager`（`NONE`）上，结果 `platform.py` 静默把三级开关写回 `False`（这两版必须切 `FULL_DECODE_ONLY` 或 `FULL` 才生效）。升级到 **`v0.34.0` / `main`** 后，普通 `PIECEWISE` 与 `FULL_AND_PIECEWISE` 已改为保留逐段 `npugraph_ex` 编译优化，只有 `NONE`、不支持 `NPUGRAPH_EX` 的硬件或开启可断图（breakable cudagraph）才会置为 `False`。
2. **`enable_static_kernel=True` 搭配 `enable_npugraph_ex=False` 的版本行为变化**：在 **`v0.30.0` / `v0.32.0rc`** 中，`AscendCompilationConfig` 内置硬断言 `assert self.enable_npugraph_ex`，组合配置会直接报错退出；**`v0.34.0` / `main`** 已移除该配置期断言（仅保留 `super <= static` 断言），允许关闭 `npugraph_ex`（或可断图清零 `enable_npugraph_ex`）时由 `static_kernel.py` 在热身期独立编译静态核。
3. **排障隔离与首请求编译开销**：开启后会增加编译期耗时并施加 `inplace_pass=False` 等图约束；定位未知算子报错或图捕获崩溃时，常先设 `{"ascend_compilation_config": {"enable_npugraph_ex": false}}` 做最小二分隔离。

## 何时改用其他组合

- **Atlas A2 / A3 / A5 全图模式（`FULL_DECODE_ONLY` / `FULL`）及 `v0.34.0+` 普通分段模式（`PIECEWISE` / `FULL_AND_PIECEWISE`）**：保持默认 `enable_npugraph_ex: true`。
- **`v0.30.0` / `v0.32.0rc` 分段模式、310P 设备、可断图或排查图编译层异常**：设为 `false`（或保持默认自动降级），常规图编译走本地 `fusion_pass_compile`，可断图则直接跳过模型编译。

想看 `enable_npugraph_ex` 在不同图模式与设备下何时被静默置为 `false`，以及与 `enable_static_kernel` 的联动，可以[在推理工作台中试配与校验本参数 →](#/tools?fromPage=enable-npugraph-ex-ffc890dd7afe&knob=cfg_enable_npugraph_ex)，并对照[昇腾附加配置体系](../concepts/ascend-config-system.md)核对图模式依赖。

## 对照源码

- **字段声明、硬件能力裁剪与依赖断言**：`c09d3e20:ascend_config.py#L122, #L149-L169` [C1][C2] 与 `hardware_profile.py#L246-L273` [C6]。
- **各 `CUDAGraphMode` 分支覆盖与 `splitting_ops` 处理**：`c09d3e20:platform.py#L1306-L1352` [C3]。
- **编译路径分流、Triton 缓存跳过与哈希因子**：`c09d3e20:compiler_interface.py#L128-L253, #L266-L337` [C4][C5]；官方文档见 `graph_mode.md#L124-L178` [S7]。
- **待核**：本工作区无 NPU 实机，尚未隔离测量仅开关 `enable_npugraph_ex`（不叠静态核）时的端到端 TPOT 差值 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["ascend_compilation_config"]["enable_npugraph_ex"]` |
| 所属类 | `AscendCompilationConfig` |
| 类型 | `bool` |
| 默认表达式 | `True` |
| 定义 | `vllm_ascend/ascend_config.py:122` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if not get_current_hardware_profile().supports(HardwareCapability.NPUGRAPH_EX):
    if self.enable_npugraph_ex:
        logger.warning('npugraph_ex is not supported by the current hardware profile. Disabling it.')
    if self.enable_static_kernel:
        logger.warning('static kernel requires npugraph_ex, which is not supported by the current hardware profile. Disabling it.')
    if self.enable_super_kernel:
        logger.warning('super kernel requires static kernel, which is not supported by the current hardware profile. Disabling it.')
    self.enable_npugraph_ex = False
    self.enable_static_kernel = False
    self.enable_super_kernel = False
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendCompilationConfig.enable_npugraph_ex` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
