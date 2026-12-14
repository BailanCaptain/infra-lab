---
id: ops-and-kernels
title: 算子与 kernel：从数学语义到设备实现
type: feature
summary: >-
  模型里的一次运算如何经 CustomOp 方法分派、PluggableLayer 整层替换、量化方法或注意力后端落到 torch_npu 与自编译扩展，再经 CANN 下发成设备核函数。以 v0.30.0 标准 Qwen3 走通四层调用、三道关卡、vLLM IR 优先级与常见算子族选路。
legacyAnchors:
  在-glm-双机上一个-token-沿一层走过哪些算子: 标准模型与量化-moe-各自落到哪些算子
  同一层为何能走不同的算子分派: 标准模型与量化-moe-各自落到哪些算子
  特殊的几类层各自落到哪个算子: 标准模型与量化-moe-各自落到哪些算子
  常见误解: 换了-python-类就一定经过同一种前向分派吗
  生产边界与防坑速查表: 分派配置与扩展加载排障核对
  量化矩阵乘w8a8: 标准模型与量化-moe-各自落到哪些算子
  注意力与-moe-分发合并: 标准模型与量化-moe-各自落到哪些算子
aliases:
  - ops
  - register_ascend_customop
  - aclnn
  - csrc
  - torch_npu
  - 自定义算子
  - _C_ascend
  - CustomOp
  - kernel
  - 核函数
  - vLLM IR
  - ir_op_priority
  - ir-op-priority
  - maybe_inplace
  - PTA
  - OpPlugin
chapters:
  - '16'
order: 10
sources:
  - 'vllm@ced6857a:vllm/model_executor/custom_op.py#L25-L210'
  - 'vllm@ced6857a:vllm/model_executor/custom_op.py#L270-L360'
  - 'vllm@ced6857a:vllm/config/compilation.py#L1011-L1032'
  - 'vllm@ced6857a:vllm/config/vllm.py#L1601-L1615'
  - 'vllm@ced6857a:vllm/ir/op.py#L327-L366'
  - 'vllm@ced6857a:vllm/compilation/passes/ir/lowering_pass.py#L43-L69'
  - 'vllm@ced6857a:vllm/config/kernel.py#L397-L419'
  - 'vllm@ced6857a:vllm/model_executor/layers/linear.py#L241-L246'
  - 'vllm@ced6857a:vllm/model_executor/layers/attention/attention.py#L225-L232'
  - 'vllm@ced6857a:vllm/model_executor/layers/activation.py#L116-L125'
  - 'vllm@ced6857a:docs/design/custom_op.md#L1-L316'
  - 'vllm@ced6857a:docs/design/vllm_ir.md#L1-L615'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L100-L165'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L544-L588'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L819-L955'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L250-L382'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/layernorm.py#L81-L124'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/__init__.py#L35-L55'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L94-L140'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/token_dispatcher.py#L90-L125'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1310-L1378'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/compiler_interface.py#L317-L337'
  - >-
    raw:sha256-27c83d31e48f1e89a9eac97dd56e684db06c552ce727013a0fb1e1b183811e47.md#L1-L1026
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: matmul-and-weights
    kind: builds-on
    note: 先理解矩阵运算的输入输出
  - to: tensor-layout
    kind: builds-on
    note: 融合算子与量化权重常要求 FRACTAL_NZ 分形排布，布局规则见该页
  - to: npu-worker-lifecycle
    kind: builds-on
    note: Worker 启动第①步完成 register_ascend_customop 注册与硬件能力门控
  - to: attention-backend-family
    kind: builds-on
    note: 后端选择决定注意力落到哪个算子
  - to: quantization
    kind: builds-on
    note: W8A8 的量化方法决定线性层调哪个算子
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-27c83d31e48f1e89a9eac97dd56e684db06c552ce727013a0fb1e1b183811e47.md
  - >-
    raw/sha256-4b3a7273e08d4e338ae17b4d2c063590921f424a7c1c2dbce09ce19e7698a655.md
---

## 一次矩阵乘，到底是谁在算？

模型代码里写的是「一次均方根归一化（RMSNorm）、一次线性变换（Linear）」。这一行 Python 要在昇腾芯片（NPU）上真正算起来，中间还要转手四次：先决定这个模块换成谁的实现，再选定调哪个算子接口，接着由 **CANN**（昇腾底层算子库与设备运行时软件栈）挑分块并排任务，最后才在设备上启动一段叫 **kernel（核函数）** 的程序（主机异步下发流水见[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。

先把两个词分开：**op（算子）** 是对一类运算的接口与语义约定（叫什么名字、吃什么形状、出什么形状）；**kernel（核函数）** 是设备上真正执行搬数据、分块、循环的那段程序。一个算子可以启动多个 kernel，多个数学运算也可以融合进一个 kernel——所以「模型里有多少次运算」和「设备上启动了多少次 kernel」不是同一个数：

```wiki-diagram
file: ops-layers
```

图里第二层的三条路是 `vllm-ascend` 接管实现的三种主要入口（注意并非所有层都靠同一张替换表：`CustomOp` 换方法、`PluggableLayer` 换整层、量化走量化方法、注意力走后端表，至少四套机制并存），最终汇入第三层的两类算子：第一类随 `torch_npu`（昇腾 PyTorch 适配插件 **PTA**，经 **OpPlugin** 映射到 CANN 接口）发布，涵盖 **PA**、**FIA** 与 **ATB** 等内置加速算子；第二类由本仓库用 **AscendC** 或 **Triton** 自编译成扩展与融合算子。

| 层 | 它是什么 | 谁负责 | 在哪能看到 |
| --- | --- | --- | --- |
| 模型模块 | PyTorch 的一个 Module，只写数学意图 | vLLM 本体的层定义，或模型文件 | 模型文件里 `self.mlp(...)` 这样的调用 |
| 换实现 | 把模块换成昇腾版，或按量化配置挑算法 | `vllm-ascend` 的替换表、量化方法 | 进程启动时注册一次，之后不再变 |
| 算子接口 | 一次带名字、带形状约定的调用 | `torch_npu` 已有算子，或仓库自编译扩展 | Python 里 `torch_npu.xxx` 或 `torch.ops` 下的调用 |
| 运行库 | 挑分块与实现、排任务、下发到卡 | CANN 的 `aclnn`（单算子 C 调用接口）与运行时 | C++ 适配层，Python 侧看不到 |
| kernel | 设备上执行的程序 | 算子包，或仓库自编译的 AscendC 代码 | 开放实现可读设备源码；实际选用与启动次数看 profiling |

在 `v0.30.0` 标准主基线下，**Qwen3-8B** 与 **Qwen3-30B-A3B** 的层内运算分别走三类入口进入昇腾实现：`RMSNorm` 与门控激活 `SiluAndMul`（SwiGLU）继承 `CustomOp` 并绑定 `forward_oot`；QKV 线性投影与混合专家计算继承 `PluggableLayer` 并配合量化方法选路；注意力经 `Attention` 层转入注意力后端。选好算子后，再按图模式档位分三路送入 NPU 执行流：

```wiki-diagram
file: ops-ir-selection-qwen3
```

- **`enforce_eager = True`**：Python 逐算子即时下发（eager）到 `torch_npu`，零录图开销，常用于排障或 `profile_run`。
- **分段编译模式（`PIECEWISE` / `FULL_AND_PIECEWISE`）**：平台在 FX 图中设置注意力与跨卡切分点 `splitting_ops`，并主动关闭 `npugraph_ex`、静态核与超核，`AscendCompiler` 选择编译路径。可回放的子图由运行时分别捕获为 `ACL Graph`，被切出的注意力算子仍按 eager 执行。
- **纯整图模式（如 `FULL_DECODE_ONLY`）**：平台清空 `splitting_ops` 保持 decode 整图不断裂；开启 `enable_npugraph_ex` 时转入 `npugraph_ex` 编译融合，关闭时走 `fusion_pass_compile`，配合整图回放减少主机侧逐算子下发（prefill 仍走 eager）。

运行期每轮批数据按**批次描述符**（`BatchDescriptor`）走向不同回放路径：假设后端支持这两条路径，且事先捕获了对应批次档位。4 条请求各生成 1 个词（`[1, 1, 1, 1]` 纯 decode，总宽 `4`）命中 `FULL` 整图单次提交；3 条请求混入 2-token prefill（`[2, 1, 1]`，总宽同为 `4`）在 `FULL_AND_PIECEWISE` 下切入 `PIECEWISE` 分段回放。此外注意区分**实现选择**与**编译选择**：上游在 `CustomOp` 未启用时仍将原生方法交给编译选择器处理，禁用 `CustomOp` 不等于必然以 eager 逐算子执行（第五层核函数分块细节见[从算子到 AI Core](op-to-ai-core.md)）。

## 为什么要分这么多层，代价是什么？

在 `v0.30.0` 中，替换表与运行时扩展统一由硬件能力档案 `HardwareProfile` 驱动：昇腾 310P 通过 `COMPATIBILITY_OP_IMPLEMENTATIONS` 自动覆写为 `_310p` 兼容子类；运行时自编译扩展则查 `RUNTIME_CUSTOM_OPS`（`v0.30.0` 在昇腾 950/A5 上禁用该能力）。同时量化选择挂在层的量化方法对象上（见[量化机制](quantization.md)），常见算子与自编译扩展并存（见[新模型与自定义算子开发指南](dev-new-model-and-custom-op.md)）。分层带来的四项排障注意点如下：

- **调用链跨越四层**：模型文件里的一次调用要跨替换表、量化方法与芯片能力档案才能落到真正执行的算子（见[请求调用链](request-call-chain.md)）。
- **自编译扩展缺失时并非总能回退**：`v0.30.0` 的 `AscendRMSNorm` 带残差路径直调 `vllm_ascend_C` 无回退（`v0.34.0+` 恢复回退），部分线性注意力 prefill 扩展缺失更会直接抛错。
- **融合算子对权重排布有要求**：W8A8 专家的分组矩阵乘与 SwiGLU 融合路径要求昇腾分形排布 **[NZ 格式](tensor-layout.md)**（`FRACTAL_NZ`），权重需在加载后预先转换。
- **一次算子调用未必只启动一个 kernel**：单次启动也可多核分块循环，分块数不等于 kernel 启动次数，真实启动次数以设备 profiling 为准。

## 换了 Python 类，就一定经过同一种前向分派吗？

先选 Python 类（替换表只换 Python 类，类内可调 `torch_npu`、自编译扩展或按 `HardwareProfile` 分支回退），构造时再绑前向方法，运行前再看二进制扩展能否加载——这三道关卡彼此独立：

```wiki-diagram
file: ops-and-kernels-fig-dispatch-gate
```

`RMSNorm` 属于 `CustomOp`（`__new__` 查 OOT 替换表换成 `AscendRMSNorm`，`__init__` 按 `custom_ops` 列表绑原生或平台方法）；而 `Linear`、`GateLinear`、`MoERunner`、`RoutedExperts` 继承 `PluggableLayer`（整类替换，不走 `CustomOp` 的方法开关分派）。

| 要决定的事 | 查什么 | RMSNorm 的例子 |
| --- | --- | --- |
| 创建哪个类 | OOT 替换表，以原类名为键 | 用类名 `RMSNorm` 找到 `AscendRMSNorm` |
| `CustomOp` 的方法开不开 | 运行时类上的 `name` 与 `custom_ops` 列表 | 上游原类注册名为 `rms_norm`；Ascend 登记时将 `name` 设为大写 `RMSNorm` |
| 真正执行什么 | 所选类的实际前向方法 | 原生方法可能进入 IR；Ascend 方法直接调用 NPU 算子 |

## 同一个算子，为什么还会出现 IR 优先级？

**vLLM IR（计算图中间表示）** 在计算图里保留操作语义，再为它选择具体实现。只有模块的实际执行方法进入原生 IR 操作时，`--ir-op-priority` 才会参与；正常启用的 `AscendRMSNorm` 直接调用 NPU 算子，不经过 IR：

```wiki-diagram
file: ops-ir-selection
```

优先级决定尝试顺序，参数条件（如输入精度 FP16 vs BF16）决定这一轮选谁；编译路径用 fake tensor 静态选定写进图，eager 路径用真实张量动态选定。另需留意 `maybe_inplace`（允许原地覆盖输入内存）：普通重载命中会原地写的实现时框架会先复制保护输入；选择 `maybe_inplace` 后调用方交出了旧输入所有权（仅在被选实现支持原地写时才真正复用），编译期若发现交出的输入被后续节点再次读取会直接抛 `used again after the node` 拒绝改写。

## 标准模型与量化 MoE 各自落到哪些算子

在 `v0.30.0` 标准路径下，`Qwen3-8B` 与 `Qwen3-30B-A3B` 的典型层内运算落点如下（异构 `GLM-5.3-Flash` 归档于[GLM 昇腾运行时分册](glm-5-3-flash-ascend-runtime.md#输入打包npumodelrunner-两步步进与逐层算子映射)）：

- **量化矩阵乘（W8A8）**。只看实际启用动态 W8A8 的线性层。先调 `npu_dynamic_quant` 将激活按 token 动态量化为 `INT8`（产出 FP32 缩放系数），再调 `npu_quant_matmul` 把权重逐通道（per-channel）缩放与激活逐 token 缩放一并交入，在算子内部完成反量化并按原激活类型输出，本例是 `BF16`。未量化的线性层仍做浮点矩阵乘（普通动态 W8A8 权重加载后按 NZ 策略转换，见[量化机制](quantization.md#哪些矩阵是-8-位哪些保持-bf16)）。
- **注意力与 MoE 分发合并**：`Attention` 经[注意力后端家族](attention-backend-family.md)落到具体算子（如 FIA；源码中附带的纯 PyTorch 参考实现通常仅供单元测试调用）；MoE 通信与专家计算按每卡专家数、EP 规模与对齐 token 数在 **MC2** 与 AllGather 间选路（不按 prefill/decode 二分：短 prefill 也可走 MC2，超容量大片提示词才换 AllGather；通过 `hasattr` 探测 `npu_moe_distribute_dispatch_v2` 成组决定分发与合并接口版本，`torch_npu` 须成套匹配）。专家计算先备好激活量化值（分发已带回则复用），首组 grouped matmul + SwiGLU 在 MC2 且首组权重无额外缩放偏置与量化偏移时进入融合候选（再按融合开关、EPLB 与量化格式挑自编译融合、设备融合或分离执行），最后跑第二组 grouped matmul；W8A8 两份专家权重加载后预先转成 NZ 格式。

## 分派配置与扩展加载排障核对

| 症状 / 边界场景 | 真实根因与边界条件（`v0.30.0` 主基线） | 排查顺序与处置方式 |
| --- | --- | --- |
| **传了 `--compilation-config '{"custom_ops":["all","-rms_norm"]}'` 仍未切到原生 IR** | 平台按 `AUTO_ENABLE_CUSTOM_OPS` 强制把 `custom_ops` 覆写为 `["all"]`，且 Ascend 登记时把 `name` 设为大写 `RMSNorm` | 先核对最终生效的 `compilation_config.custom_ops` 与实例实际类名及 `name` |
| **写 `["all,-rms_norm"]` 启动直接报语法错误** | `custom_ops` 每个规则必须占独立列表元素，逗号不是元素内分隔符；`all` 与 `none` 不可混用 | 拆成 `["all", "-rms_norm"]`；同名正负冲突会抛 `ValueError` |
| **开启 `VLLM_BATCH_INVARIANT` 或在 A5 跑带残差 RMSNorm 报错** | `v0.30.0` 下 `enable_custom_op()` 对批不变与 A5 返回 `False`，但 `AscendRMSNorm` 带残差分支未做 `if` 回退，仍直调 `vllm_ascend_C` | 核对目标芯片与镜像扩展加载；升级至 `v0.34.0+` 后已恢复回退与 A5 `RUNTIME_CUSTOM_OPS` |
| **导入自定义扩展失败或报缺 `libcust_opapi.so`** | `enable_custom_op()` 懒加载 `vllm_ascend_C` 仅在非编译状态且 `ImportError` 包含 `libcust_opapi.so` 时才补库路径重试一次，仍失败置假 | 检查镜像是否编译安装自定义扩展与 CANN 算子库路径；`COMPILE_CUSTOM_KERNELS=0` 仅打告警不阻断启动 |
| **设置了 `--ir-op-priority` 却毫无变化** | 只有模块进入原生 IR 分派路径时优先级才生效；昇腾 `forward_oot` 直调 `torch_npu` / 扩展算子 | 先确认该层绑定的是 `forward_native` 还是 `forward_oot`；勿同时从顶层 CLI 与 `KernelConfig` 重复配置同一算子 |
| **在 `maybe_inplace` 改写后编译报 `used again after the node`** | 把输入张量交出给允许原地复用的重载后，后续计算图节点又读取了旧输入 | 改用普通重载或先显式克隆需保留的输入张量 |

## 对照源码

### 怎么开

- **进程启动注册**：Worker 初始化时必定按序执行 `register_dummy_fusion_op()` → `register_ascend_customop(vllm_config)` → 初始化昇腾配置 [C13]；`COMPILE_CUSTOM_KERNELS` 设为假仅打印告警，不阻断启动。
- **自编译扩展懒加载**：`enable_custom_op()` 首次调用才导入 `vllm_ascend.vllm_ascend_C` 并缓存在进程内全局变量中，以便启动早期仍可修改 `ASCEND_RT_VISIBLE_DEVICES` [C14]。在 `v0.30.0` 下，开启 `VLLM_BATCH_INVARIANT` 或芯片档案未声明 `RUNTIME_CUSTOM_OPS`（A5 在 `v0.30.0` 不含该能力）会使扩展门控返回假 [C16]。
- **`custom_ops` 与 IR 入口**：`PluggableLayer` 换整类、`CustomOp` 按 `enabled()` 绑定 `forward_oot` 或 `forward_native`（禁用后原生方法仍经 `maybe_compile` 决定是否编译）[C1][S11]；昇腾按 `AUTO_ENABLE_CUSTOM_OPS` 自动将 `custom_ops` 设为 `["all"]` [C21]。`--ir-op-priority` 对应 `KernelConfig.ir_op_priority`，平台默认追加到用户列表后并去重，`ir_enable_torch_wrap` 缺省仅在 `VLLM_COMPILE` 且 `backend=inductor` 时开启 [S12]。

```wiki-diagram
file: ops-dispatch-flow
```

### 会报什么错

- **`custom_ops` 语法与冲突**：元素写成 `["all,-rms_norm"]`、空串、仅正负号或 `all`/`none` 混用会在配置校验阶段被拒，同算子同时正负声明抛 `ValueError` [C3]。
- **IR 优先级与 `maybe_inplace`**：拼错实现名在安装优先级时触发注册检查；不支持当前平台的实现会被过滤并在缺兜底时补回 `native`；把交出给 `maybe_inplace` 的输入再次用于后续节点会抛含 `used again after the node` 的 `ValueError` [C5]。
- **扩展加载与接口成套性**：`enable_custom_op()` 遇 `libcust_opapi.so` 导入错误会补库路径重试一次再置假；MoE 分发通过 `hasattr` 探测 `npu_moe_distribute_dispatch_v2` 决定分发与合并接口版本，不匹配时不在探测期报错而会在实际调用期失败 [C20]。

### 开销和什么时候别开

- **分派与融合成本**：替换表仅在启动期注册，`CustomOp` 在构造期把前向方法绑定在实例属性上，每次前向只是一次属性调用，不重复查表 [D]。带残差归一化仍需写回更新后的残差，量化矩阵乘在接口内反量化且常要求权重预转 NZ 格式，实际读写节省与耗时须靠设备 profiling 验证 [I]。
- **排查隔离**：批不变模式下必须关闭自编译扩展；排查精度问题可关闭扩展对照 `torch_npu` 结果，但须先核对具体版本与算子是否存在回退路径（如 `v0.30.0` 的 `AscendRMSNorm` 带残差路径无回退）[C17]。

### 源码位置

- **上游 `CustomOp` / `PluggableLayer` / IR（`vllm@ced6857a`）**：类替换与方法分派见 `custom_op.py`（来源 1–2），`custom_ops` 校验与默认补齐见 `compilation.py` / `vllm.py`（来源 3–4），IR 分派、假张量 lowering 与 `ir_op_priority` 见 `ir/op.py`、`lowering_pass.py` 与 `kernel.py`（来源 5–7），标准三类层基类见 `linear.py`、`attention.py`、`activation.py`（来源 8–10），官方设计母文见 `custom_op.md` 与 `vllm_ir.md`（来源 11–12）。
- **昇腾注册、能力档案与算子选路（`vllm-ascend@c09d3e20`）**：Worker 注册链见 `worker.py`（来源 13），扩展门控与 310P 能力注册见 `utils.py` 与 `hardware_profile.py`（来源 14–16），`AscendRMSNorm` / `AscendGemmaRMSNorm` 见 `layernorm.py`（来源 17），占位融合算子见 `ops/__init__.py`（来源 18），动态 W8A8 与 MC2 分发见 `w8a8_dynamic.py` 与 `token_dispatcher.py`（来源 19–20），分段/整图编译开关与编译器见 `platform.py` 与 `compiler_interface.py`（来源 21–22），离线核验底稿见快照 [S23]。
- **推导与待核边界**：构造期定死前向方法推出热路径不重复查表、候选 A 的 FP16/BF16 选择属教学示意 [D]；实机各算子的真实 kernel 启动次数、设备耗时与稠密 MLP 是否命中 SwiGLU 融合分支仍缺 A2 设备 profiling [I]。
