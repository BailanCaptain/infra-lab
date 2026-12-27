---
id: enable-super-kernel-ce990e186bfa
legacyAnchors:
  一句话: 它优化什么，和前两级开关是什么关系？
  为什么存在: 在哪两步生效，为什么写了 true 却没开？
  开了的代价: 启动耗时是谁的账，编译缓存与版本迁移怎么查？
  启动耗时是谁的账编译缓存怎么变放到-glm-双机能开吗: 启动耗时是谁的账，编译缓存与版本迁移怎么查？
title: enable_super_kernel
type: param
summary: >-
  ascend_compilation_config 中的第三级图编译优化开关（Super Kernel）：在编译与 ACL Graph 捕获期把符合条件的相邻静态子算子合并为单个超级核，省略时自动跟随 enable_static_kernel；v0.30.0 / v0.32.0rc 仅在支持 NPUGRAPH_EX 的硬件配整图模式生效，v0.34.0 / main 扩至普通分段图保留。
aliases:
  - ascend_compilation_config.enable_super_kernel
  - 超级内核开关
  - super_kernel_optimize
  - super_kernel_scope
chapters:
  - '16'
origin: seed
verified:
  - releases/v0.30.0
evidence: C
updated: '2026-12-02'
relations:
  - to: npugraph-ex
    kind: builds-on
    note: 它是 npugraph_ex → static kernel 之上的第三级，三级分工与融合边界在那一页
  - to: enable-static-kernel-0a7b93dc8b97
    kind: builds-on
    note: 以 enable_static_kernel=True 为前置条件，且省略超核键时会自动跟随静态核开关同步置真
  - to: acl-graph
    kind: builds-on
    note: 第二个生效点在 ACL Graph 捕获期：将模型执行体框入 scope，录完再提交 super_kernel_optimize
  - to: ascend-config-system
    kind: builds-on
    note: 位于 additional_config.ascend_compilation_config 内，省略跟随与严格未知键校验由 AscendConfig 承载
  - to: ops-and-kernels
    kind: builds-on
    note: 把静态编译出的相邻设备子算子合并并自动插同步，减少逐算子下发开销
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L124'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L112-L170'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/compiler_interface.py#L149-L160'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/compiler_interface.py#L266-L281'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/acl_graph.py#L210-L252'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1310-L1345'
  - 'vllm-ascend@c09d3e20:vllm_ascend/config_utils.py#L43-L50'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L355-L381'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/configuration/additional_config.md#L95-L101'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/graph_mode.md#L228-L287'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它优化什么，和前两级开关是什么关系？

`enable_super_kernel` 的作用是把静态编译后可连续执行的相邻子算子合并成一个更大的 **Super Kernel（超级核）**（[kernel](../concepts/ops-and-kernels.md) 指单个算子在 NPU 上运行的底层设备程序）。开启它可以把原本逐个启动的小核合成大核、压低 Decode 阶段逐算子下发开销，但前提是必须先承担静态算子预编译带来的分钟级启动等待；若追求快速拉起服务，或在 `v0.30.0` / `v0.32.0rc` 默认的 `FULL_AND_PIECEWISE` 分段图模式下，应保持 `enable_static_kernel` 与本开关关闭。

它是 `--additional-config` 下 `ascend_compilation_config` 子字典里的第三级图编译优化开关，要求设备具备 `NPUGRAPH_EX` 硬件能力（如 Atlas A2 / A3 / A5）；在 `v0.30.0` / `v0.32.0rc` 仅配合 `FULL` 或 `FULL_DECODE_ONLY` 整图模式生效，`v0.34.0` / `main` 已改为在普通 `PIECEWISE` / `FULL_AND_PIECEWISE` 分段图下也保留本开关。前两级先把计算图交给昇腾图编译器（`enable_npugraph_ex`），再按固定解码批次形状预编译静态算子二进制（`enable_static_kernel`）；本级在此基础上识别可合并子图，将相邻子 kernel 拼在一起并按数据依赖自动插入内部同步。遇到不支持融合的算子时，范围会被截成多段，不保证整张网只剩一个大核，实际融合覆盖率与性能收益仍须在目标设备上实测（分工详见 [npugraph_ex](../concepts/npugraph-ex.md)）。

最容易踩坑的是它的**省略跟随与逐级依赖规则**：配置里只写 `"enable_static_kernel": true` 而省略本项时，校验器会自动把 `enable_super_kernel` 补成 `true`。反过来，显式开启本项在四版本均硬性要求 `enable_static_kernel` 为真，而 `enable_static_kernel` 对 `enable_npugraph_ex` 的配置期断言在 `v0.30.0` / `v0.32.0rc` 生效、在 `v0.34.0` / `main` 已移除：

| 级别与配置键 | 做什么 | 默认行为与依赖 |
| --- | --- | --- |
| 第一级：`enable_npugraph_ex` | 把计算图交给昇腾图编译器做图级优化 | 默认 `true`；`v0.30.0` / `v0.32.0rc` 为后两级必选底座 |
| 第二级：`enable_static_kernel` | 图捕获时按固定批次形状预编译静态算子二进制 | 默认 `false`；`v0.30.0` / `v0.32.0rc` 要求 `enable_npugraph_ex` 为真，`v0.34.0+` 移除该配置期断言 |
| 第三级：`enable_super_kernel` | 在静态算子二进制上合并相邻子 kernel 并自动插同步 | 省略时跟随 `enable_static_kernel`；四版本均要求 `enable_static_kernel` 为真 |

如果只想开静态算子、单独关掉 Super Kernel 做排障或耗时对照，必须在 JSON 中显式写布尔值 `"enable_super_kernel": false`。下面以标准 `Qwen/Qwen3-8B` 给出补齐整图模式的**配置形式示例**（本工作区无 NPU 实机执行验证）：

```bash
vllm serve Qwen/Qwen3-8B \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
  --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":true, "enable_static_kernel":true, "enable_super_kernel":false}}'
```

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与类型 | `additional_config["ascend_compilation_config"]["enable_super_kernel"]`（非可空 `bool`） | 必须嵌套在 `ascend_compilation_config` 内，误放顶层会被 `extra="forbid"` 启动即拒收 |
| 默认值与 `null` 行为 | 静态默认 `False`，省略且传了 `enable_static_kernel` 时自动跟随其值 | 显式传 `null` 不算省略，会被布尔校验直接拒绝；字符串 `"false"` 宽松转为 `False` |
| 硬前置条件 | `enable_static_kernel=true`（`v0.30.0` / `v0.32.0rc` 另须 `enable_npugraph_ex=true` 与 `FULL` / `FULL_DECODE_ONLY`） | 缺 `enable_static_kernel` 触发 `AssertionError`；`v0.30.0` / `v0.32.0rc` 分段模式全清零，`v0.34.0` / `main` 普通分段图保留（仅 `NONE` 清零） |
| 硬件能力门槛 | 需硬件画像具备 `HardwareCapability.NPUGRAPH_EX`（如 Atlas A2 / A3 / A5） | Atlas 300I DUO（310P）等不支持硬件打印 `current hardware profile` 告警并把三级开关全降级为 `False` |
| 启动与缓存代价 | 强绑定 `enable_static_kernel` 的分钟级预编译，且进入编译器哈希因子 | 切换本开关会改变编译缓存键；单独测 Super Kernel 增量必须固定 `enable_static_kernel=true` 对照 |

## 在哪两步生效，为什么写了 true 却没开？

三级整体编译开关与局部子图替换规则（`fuse_*`）分属两层。图融合管理器里的 `fuse_norm_quant`、`fuse_qknorm_rope`、`fuse_muls_add` 只在编译期匹配替换局部子图，而 `enable_super_kernel` 会在**图编译期**和 **ACL Graph（昇腾静态计算图录播）捕获期**两处先后介入：

```wiki-diagram
file: param-enable-super-kernel
```

1. **图编译期注入优化选项（仅 `enable_npugraph_ex=True` 时进入）**：`compiler_interface.py` 先进入 `enable_static_kernel` 为真的分支，再检查 `enable_super_kernel`。为真时，向 `npugraph_ex` 的 `options` 字典写入 `super_kernel_optimize=True` 与 `super_kernel_optimize_options={"dcci_after_kernel_end": [".*"]}`（**DCCI** = Data Cache Clean & Invalidate，在每个合并核结尾刷回并失效片上数据缓存以保持一致性）。在 `v0.34.0` / `main` 下若 `enable_npugraph_ex=False`（含跳过模型编译的可断图模式），不会进入该编译期分支，而是由 Worker 在图预热阶段通过 `static_kernel.py` 编译静态核，并交由下方捕获期钩子执行 Super Kernel 合并。若在硬件能力降级后仍保持 `enable_super_kernel=True` 却关闭了 `enable_static_kernel`，四版本均会在配置校验期直接触发 `AssertionError` 拦截。
2. **ACL Graph 捕获期框定 `scope` 并触发合并**：录制语言模型整图时，封装器用上下文管理器 `super_kernel_scope("full_model", self.enable_super_kernel)` 包住 `self.runnable(*args, **kwargs)`。开启状态下，捕获前后依次调用 `torch.npu.super_kernel_scope_begin("full_model")` 与 `scope_end("full_model")`；整张图录完后，再调用 `aclgraph.super_kernel_optimize(...)` 提交合并。
3. **捕获范围与核验边界**：范围名虽叫 `full_model`，实际只覆盖该语言模型封装器的 `runnable`，多模态视觉编码图由独立的 [EncoderAclGraphManager](../concepts/multimodal-encoder-cache.md#vit-预算打包与昇腾-encoderaclgraphmanager-图捕获回放) 按视觉词元预算分桶捕获。启动日志 `Super kernel optimization is enabled for ACL graph capture.` 仅证明接口已被调用；实际合并了多少子 kernel 与端到端耗时变化，仍须对比性能剖析产出的 `kernel_details.csv`（算子数、耗时及 `Block Dim`）。

排查「写了 `true` 却没生效或直接启动报错」时，按顺序过这四道闸门：

| 排查闸门 | 检查逻辑与失败表现 |
| --- | --- |
| **1. 键名与类型解析** | `@config` 默认 `extra="forbid"`，拼错子键或传 `null` 直接启动报错；只有彻底省略该键且传入了 `enable_static_kernel` 时，before validator 才会自动复制其值 |
| **2. 硬件能力降级** | 检查 `HardwareCapability.NPUGRAPH_EX`；不支持硬件打出含 `current hardware profile` 的告警，将三级开关一并写回 `False`（排查日志不要只搜 `310P`） |
| **3. 依赖断言** | 硬件降级后，四版本均在开启 `enable_super_kernel` 时断言 `enable_static_kernel` 为真；`v0.30.0` / `v0.32.0rc` 另断言 `enable_static_kernel` 须 `enable_npugraph_ex` 为真（`v0.34.0+` 已移除该条配置期断言） |
| **4. 图模式覆写** | `v0.30.0` / `v0.32.0rc` 仅 `FULL` / `FULL_DECODE_ONLY` 保留三级开关，`NONE` 与分段模式（含默认 `FULL_AND_PIECEWISE`）全部写回 `False`；**`v0.34.0` / `main` 改为在普通 `PIECEWISE` / `FULL_AND_PIECEWISE` 下保留**，仅 `NONE` 清零（可断图则跳过模型编译并置 `enable_npugraph_ex=False`，静态核改在图预热期编译，捕获期仍保留超核），详见 [ACL Graph](../concepts/acl-graph.md) |

## 启动耗时是谁的账，编译缓存与版本迁移怎么查？

- **拆分 `static_kernel` 与 `super_kernel` 的耗时归属**：官方文档提到的几分钟到几十分钟启动图捕获耗时，主要来自 `enable_static_kernel` 按批次形状编译静态算子二进制，并非 `enable_super_kernel` 单独增加的固定开销。要测量 Super Kernel 自身增量，必须固定 `enable_static_kernel=true`、只切换 `enable_super_kernel` 做对照。
- **编译缓存键隔离，不删旧产物**：`v0.30.0` 的 `AscendCompiler.compute_hash`（`v0.34.0+` 重构为 `compile_factors`）会把 `torch_npu_version` 与三级编译开关一并计入缓存键。切换本开关会落到新的缓存目录，无法直接复用另一状态的缓存，但不会删除磁盘旧产物。
- **版本迁移边界**：`v0.30.0` 至 `main` 四版均保留本开关及 `super <= static` 断言；但从 `v0.30.0` / `v0.32.0rc` 升级到 `v0.34.0` / `main` 后，`PIECEWISE` / `FULL_AND_PIECEWISE` 不再静默清零本开关且已移除 `static <= npugraph_ex` 配置期断言（仅 `NONE`、不支持硬件或可断图路径才会关闭对应编译开关）。

## 对照源码

- **字段、省略跟随与硬件/依赖校验**：`c09d3e20:ascend_config.py#L112-L170` [C1][C2] 与 `hardware_profile.py#L355-L381` [C8]，`@config` 的 `extra="forbid"` 定义见 `config_utils.py#L43-L50` [C7]。
- **编译期注入、缓存键与捕获期调用**：`c09d3e20:compiler_interface.py#L149-L160` [C3]、`#L266-L281` [C4]、`acl_graph.py#L210-L252` [C5] 与 `platform.py#L1310-L1345` [C6]。
- **官方文档对照**：`additional_config.md#L95-L101` 将 Default 记为 `Inherits enable_static_kernel` [S9]；`graph_mode.md#L228-L287` 区分启动日志与 `kernel_details.csv` 核验 [S10]。
- **待核**：本工作区无 NPU 实机，尚无固定 `enable_static_kernel=true` 下切换本开关的启动耗时、融合算子数与 TPOT 实机对照 [D][!]。

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendCompilationConfig.enable_super_kernel` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["ascend_compilation_config"]["enable_super_kernel"]` |
| 所属类 | `AscendCompilationConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:124` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if isinstance(data, ArgsKwargs):
    if data.kwargs is None:
        return data
    kw = dict(data.kwargs)
    if 'enable_super_kernel' not in kw and 'enable_static_kernel' in kw:
        kw['enable_super_kernel'] = kw['enable_static_kernel']
    return ArgsKwargs(data.args, kw)
````

````python
if isinstance(data, dict):
    if 'enable_super_kernel' not in data and 'enable_static_kernel' in data:
        data = dict(data)
        data['enable_super_kernel'] = data['enable_static_kernel']
````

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
