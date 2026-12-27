---
id: dev-new-model-and-custom-op
title: 新模型适配与自定义算子开发实战：权重映射、量化注册与三条 NPU 算子路径
type: concept
origin: direct
legacyAnchors:
  新模型接入昇腾的四道关口: 新模型接入昇腾的四个适配核查点
  常见误解: 模型适配与算子接入常见报错核对
  生产边界与防坑速查表: 模型适配与算子接入常见报错核对
summary: >-
  当一个新模型刚开源，或某层算子成为推理瓶颈时，千万别急着复制整份模型代码、从头写 C++ 核函数。本页从“优先复用、按需定制”的工程思路出发，带你走通架构注册、权重键名映射、量化方案登记、树外算子拦截，以及三条算子开发路径与跨代硬件能力门控。
aliases:
  - 自定义算子开发
  - 新模型接入与算子开发
  - WeightsMapper
  - register_scheme
  - enable_custom_op
  - vllm_ascend_C
  - triton-ascend
  - TileLang
  - AscendC 算子接入
  - HardwareProfile 能力门控
  - HAS_TRITON
  - RUNTIME_CUSTOM_OPS
  - fake_impl
  - torch_binding_meta.cpp
  - Meta 形状推导
chapters:
  - '07'
order: 35
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/__init__.py#L1-L85'
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/deepseek_mtp.py#L80-L246'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/registry.py#L20-L62'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L540-L585'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L815-L955'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/layernorm.py#L47-L124'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/triton/triton_utils.py#L13-L65'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L310-L382'
  - 'vllm-ascend@c09d3e20:csrc/torch_binding_meta.cpp#L9-L55'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/register_custom_ops.py#L220-L235'
  - 'vllm@ced6857a:vllm/model_executor/models/utils.py#L47-L60'
  - 'vllm@ced6857a:vllm/model_executor/custom_op.py#L330-L348'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/add_custom_aclnn_op.md#L1-L33'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/persistent_csrc_build_cache.md#L1-L35'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/quantization.md#L1-L40'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: ops-and-kernels
    kind: builds-on
    note: 先理解 vLLM 算子抽象与昇腾树外算子拦截的运行时机制，再按本页动手接入新算子
  - to: op-to-ai-core
    kind: builds-on
    note: 了解矩阵核与向量核的片外搬运代价后，才能判断何时值得投入开发 AscendC 融合算子
  - to: platform-plugin-registration
    kind: builds-on
    note: 插件入口如何被 vLLM 发现并回调模型注册与平台钩子见该页
  - to: quantization-methods
    kind: builds-on
    note: 常见昇腾量化格式（W8A8、MXFP8、FP8）的数学与权重布局见该页，本页聚焦方案注册接口
  - to: acl-graph
    kind: builds-on
    note: 新算子要进入 torch.compile 分段追踪必须补齐 Meta / fake_impl 形状推导，而在运行期整图捕获阶段仍须满足捕获流安全性，边界见该页
contradicts: []
updated: '2026-12-12'
---

每当社区放出一个新的开源大模型，或者压测发现某层算子慢成了瓶颈，第一次在昇腾上做二次开发的同学最容易直觉地干两件事：把上游模型文件整份抄进 `vllm_ascend/models/` 改一遍，再撸起袖子从零手写 C++ 算子核函数。结果往往是白白多背了一座维护大山——上游每发一个版本，你就得跟着手工合并冲突。

实际上，vLLM 和 `vllm-ascend` 之间早就做好了分工：上游负责把模型的积木搭起来（比如标准 Transformer 里的 `Qwen3-8B` 稠密模型，或每个词只激活一部分专家的 `Qwen3-30B-A3B` 混合专家模型），而昇腾插件通过**树外扩展（OOT，Out-of-Tree——不改上游源码、在插件包内按接口动态接管硬件算子）**，在模型运行前悄悄把底层的归一化、旋转编码、线性层和专家路由算子替换成 **NPU**（昇腾神经网络处理器）版本。绝大多数新模型只要上游已经支持，你在昇腾上甚至一行模型代码都不用写。

本页按“能复用就不复制、能调库就不手写核”的工程节奏，带你一次走通三件事：先看新模型落地昇腾要核查哪四道关口；再看遇到真瓶颈时如何在三条 NPU 算子路径间选型；最后用统一硬件能力档案避开 950 与 310P 的跨代兼容暗礁。

## 新模型接入昇腾的四个适配核查点

想象一下，你刚从 **HuggingFace**（开源模型权重与架构配置的通用托管格式）把一套新模型权重拉到本地硬盘，要让它顺利装进昇腾显存并跑出第一个词，背后其实要过四道关卡：框架得认出模型名字、得把硬盘里的权重键名对上内存里的层、得知道这套权重该用哪套量化算法算、还得把通用算子换成昇腾 NPU 算子。

这里先提醒一个容易误会的细节：下面这四项是**工程排查清单**，并不是每次启动都死板地按“1→2→3→4”串行跑完——插件加载、算子注册、先建空模型骨架再读 `safetensors`（主流安全权重切片格式）文件，在多进程架构下各有触发时机（完整进程分工见[请求调用链的插件接入站](request-call-chain.md#vllm-ascend-从六个口子接进-vllm)和[平台插件注册](platform-plugin-registration.md)；若涉及多模态视觉编码与显存预算打包，详见[多模态视觉编码与特征缓存](multimodal-encoder-cache.md#vit-预算打包与昇腾-encoderaclgraphmanager-图捕获回放)）。

```wiki-diagram
file: custom-op-fig-model-onboarding
```

顺着图里的分岔，我们把四道关口逐个拆开看：

1. **第一关：让框架认出架构名（`ModelRegistry.register_model`）**
   服务启动时，vLLM 会翻开模型目录里的 `config.json`，读取 `architectures` 字段写着的字符串，再去全局模型登记表里找对应的 Python 模型类。如果上游 vLLM 已经内置了这个标准架构（就像 `Qwen3-8B` 和 `Qwen3-30B-A3B`），你**直接零侵入复用上游类**就行，不需要在插件里另起炉灶。只有在四类具体情况下，才需要在 `vllm_ascend/models/__init__.py` 的 `register_model()` 里补充或覆写登记：
   - **上游还没来得及合入的新架构**：比如刚发布不久的 `KimiK3ForCausalLM`。
   - **照顾老版本权重文件的历史别名**：模型更名后，旧权重里的 `config.json` 仍写着旧名字，需要挂个兼容别名指回新类。
   - **昇腾专属的前后处理或投机解码草拟头**：例如多模态模型想把图片缩放和归一化放到 NPU 上加速（`AscendQwen3_5ForConditionalGeneration`），或挂载昇腾定制的投机草稿头（`AscendQwen3DSparkForCausalLM`）。
   - **上游虽有同名文本类，但昇腾需要接管并行策略、缓存结构、层计数或权重清理**：例如上游 `vllm@ced6857a` 已经登记了 `GlmMoeDsaForCausalLM` 与 `DeepseekV41ForCausalLM`，昇腾插件仍将其覆写为昇腾定制类（如 `AscendGlmMoeDsaForCausalLM` 等），以便切到昇腾专属并行模型基类与缓存排布、正确记录流水线并行里的专家层数，并清理多余的旋转权重键。

2. **第二关：把硬盘权重键名对上内存层（`WeightsMapper` + `AutoWeightsLoader`）**
   现实里不同实验室放出的权重命名五花八门：有的给所有层套了一层多余前缀（比如 `backbone.`），有的把注意力里的查询、键、值三个投影矩阵分开保存而 vLLM 期望拼成一个 `qkv_proj`，还有的模型带了只给投机预测头用的旋转前缀 `rot.`。新手常在这里写一长串手工作坊式的 `if/replace` 循环，换个小版本就全挂了。
   更稳妥的做法是直接用上游提供的宣言式映射器 `WeightsMapper`：你只需要写清两张小字典——哪些前缀要改名或丢弃（`orig_to_new_prefix`，把目标写成 `None` 就能优雅丢弃无用键），哪些子串要替换（`orig_to_new_substr`），然后交给 `AutoWeightsLoader.load_weights(..., mapper=...)` 统一完成张量打包和多卡切分加载。在 `vllm_ascend/models/deepseek_mtp.py` 里刚好能看到一正一反两个现成例子：多词元预测头 `AscendDeepSeekMTP` 把 `"rot."` 重映射到目标层前缀并在加载回调 `_rewrite_spec_layer_name` 中还原；而同一文件里的 `AscendGlmMoeDsaForCausalLM` 则直接把 `"rot."` 映射为 `None`，加载时干净丢弃。

3. **第三关：把量化算法注册成可查的表（`@register_scheme`）**
   模型做完量化后（比如权重和激活都压成 8 位整数的 `W8A8_DYNAMIC`），线性层和混合专家（MoE）层的反量化与乘加写法各不相同。如果把所有量化格式都用 `if/elif` 塞进模型前向代码，模型文件很快就会膨胀到没法维护。
   `vllm-ascend` 的做法是把“解析配置”和“具体算子实现”解耦：启动加载量化权重时，先按模型目录里的 `quant_model_description.json` 读出每一层对应哪种量化标签；而开发者只需要在实现类头上贴一个装饰器 `@register_scheme(quant_type, layer_type)`，比如 `("W8A8_DYNAMIC", "linear")` 或 `("W8A8_DYNAMIC", "moe")`，框架就会把它登记进全局字典 `_SCHEME_REGISTRY`。真正创建权重（`create_weights`）、加载后重排（`process_weights_after_loading`）和前向计算（`apply`）时，框架只需按 `(quant_type, layer_type)` 调用 `get_scheme_class` 查表拿到对应方案类即可（具体量化数学格式与显存排布详见[量化方法与布局](quantization-methods.md)）。

4. **第四关：树外算子拦截，自动换上 NPU 实现（`register_ascend_customop`）**
   既然绝大多数模型复用了上游代码，那它们跑起来怎么会自动调用昇腾算子呢？奥秘就在启动时的树外算子注册。像均方根归一化 `RMSNorm`、门控激活 `SiluAndMul`、旋转位置编码 `RotaryEmbedding` 这类基础算子，在上游继承自 `CustomOp`；而并行线性层 `ColumnParallelLinear`（继承 `LinearBase`）和混合专家执行器 `MoERunner`（继承 `MoERunnerInterface`）则继承自同源的可插拔层接口 `PluggableLayer`。
   插件启动时，`vllm_ascend/utils.py` 里的 `register_ascend_customop()` 会先查当前芯片的硬件能力档案，组装好一张昇腾算子清单 `REGISTERED_ASCEND_OPS`——如果发现跑在昇腾 `310P` 上，还会先把清单里的 `RMSNorm`、`MoERunner` 等批量替换成 `vllm_ascend/_310p/` 目录下的兼容子类——最后逐个调用上游的 `CustomOp.register_oot(_decorated_op_cls=op_cls, name=name)` 完成接管（底层拦截与分发原理详见[算子与内核分发](ops-and-kernels.md)）。

## 三条自定义算子路径如何选型？

搞定了模型接入，接下来往往会遇到第二个实战问题：压测跑完一看性能剖析（Profiling）报告，发现某个新架构的独特操作没有现成快算子，或者几个小算子之间反复把中间结果写回主显存再读出来、把 CPU 给 NPU 喂指令的队列拖出了明显空泡（底层搬运代价与下发流水详见[算子如何落到 AI Core](op-to-ai-core.md)和[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。

这时候千万别直接跳进 C++。在 `v0.30.0` 基线下，`vllm-ascend` 给你留了三条由浅入深的算子落地阶梯，每一级换取更高硬件控制力的同时，也会抬高构建与维护门槛——把三条路径的工程代价、硬件控制力和图模式门槛摊在桌上对比，选型思路就会一目了然：

| 对比维度 | 路径 1：`torch_npu` 内置加速库（ACLNN / ATB） | 路径 2：`triton-ascend`（Python 即时编译） | 路径 3：`AscendC` 自编译核函数（`vllm_ascend_C`） |
|---|---|---|---|
| **怎么写、放哪儿** | 在 Python 里直接调用昇腾单算子加速接口 **ACLNN**（`torch_npu.npu_*`）或昇腾大模型加速库 **ATB** 扩展 | 在 `vllm_ascend/ops/triton/` 下用纯 Python 写 `@triton.jit` 核函数 | 在 `csrc/` 下编写主机编排 `op_host` 与核内计算 `op_kernel`，通过 `torch_binding.cpp` 暴露到 `torch.ops._C_ascend` |
| **编译与发布代价** | **零 C++ 编译**，跟随 `torch_npu` 和 **CANN**（昇腾异构计算架构）软件栈一起升级 | **零 C++ 编译**，首次运行时即时编译（JIT），前提是运行环境安装了 `triton-ascend` | **最高**：须接入 `csrc/build_aclnn.sh` 按芯片型号编译，改动构建输入时还须同步维护 `csrc/cmake/func.cmake` 里的构建缓存键 |
| **硬件控制粒度** | 取决于 CANN 已有算子覆盖面，没法把任意两段自定义业务逻辑焊进同一颗核里 | **中高**：很适合把逐元素运算、规约、块表索引和查询/键/值（QKV）拆分旋转揉成一颗核，但受芯片向量核片上统一缓存 **UB**（Unified Buffer，紧贴向量单元的高速小仓库）容量限制 | **最高**：可直接编排 AI Core 里的矩阵核（Cube）与向量核（Vector）流水、精细切分片上缓存块，还能把跨卡通信和计算焊成一体（如稀疏注意力、通信计算融合） |
| **图编译与整图捕获要求** | 原生支持，绝大多数情况不需要自己补形状推导 | **两道独立门槛**：① 让 `torch.compile` 构图追踪通过，须经 `direct_register_custom_op` 注册 `fake_impl` 假实现（只推形状与数据类型，不算真实数值）；② 要进运行期整图捕获（[ACL Graph](acl-graph.md)），生成的 Triton 核还须满足捕获流安全性 | **两道独立门槛**：① 构图追踪须在 `csrc/torch_binding_meta.cpp` 补齐 Meta 形状推导（面向不占显存的 `FakeTensor` 空壳张量）；② 进入 `torch.npu.graph` 捕获回放时，真实核函数本身不能包含受限的主机同步或 `rtMemcpy` 等不安全操作 |
| **典型拿手好戏** | 均方根归一化、融合注意力、标准量化矩阵乘、常见激活函数 | 块表槽位映射（`slot_mapping`）、`split_qkv_rmsnorm_rope` 融合、批不变确定性算子 | 极致热点融合（如带偏置残差归一化 `npu_add_rms_norm_bias`、多头潜在注意力 MLA / 稀疏闪存注意力 SFA、分组矩阵乘 + SwiGLU 门控激活量化融合） |

记住这条**阶梯选型铁律**，能帮你省掉八成返工：**只要 `torch_npu` 的 ACLNN 或 ATB 里已经有现成算子，就绝对不要重复造轮子**——它不仅零编译，还是后续跨代芯片和确定性模式的天然兜底。只有遇到非标计算、且瓶颈明显卡在访存搬运或小算子索引拼接时，先用 `triton-ascend` 在 Python 里快速把融合逻辑跑通并验证收益。直到真机性能剖析实锤了某颗算子就是全网头号热点、且非得把矩阵核、向量核或跨卡通信精细焊死不可，才下沉到 `csrc/` 写 AscendC C++ 核函数，并同步守好增量编译缓存契约避免持续集成（CI）复用过期产物。

> 如果你的目标平台是较新版本上的昇腾 950（`v0.34.0` 及 `main`），社区还在 `vllm_ascend/ops/tilelang/` 引入了面向 950 生态的可选 `TileLang` 即时编译路径（由 `HAS_TILELANG` 探测并配套单卡预热与 `FakeTensor` 贡献规范）；具体四版本演进差异可展开页末版本对照查看。

## 950（A5）与 310P 的硬件能力门控：千万别硬编码芯片名

假设你费心写好了一颗自定义融合算子，在手头的 Atlas A2 服务器上跑得飞快，结果合进主干一上测试集群，昇腾 950 和 310P 机器全红了。早期代码里到处散落着 `if is_310p():`、`if soc == "Ascend950":` 这类按型号写死的分支——每出一代新芯片，就得满仓库翻找几十个文件逐行补判断，漏掉一处就会炸在生产环境。

为了根治这个问题，`v0.30.0` 把芯片差异收拢成了一套不可变的**硬件能力档案（`HardwareProfile`）**：系统启动时识别出芯片家族，给每个家族发一张“能力通行证”。你在写新模型或新算子时，**严禁硬编码芯片名称**（如 `if soc == "Ascend950":`），而应该统一查询能力位 `get_current_hardware_profile().supports(HardwareCapability.XXX)`，并在调用自编译核时严格采用 `if enable_custom_op(): ... else: torch_npu.*` 双分支回退：

| 能力项 / 运行时约束 | Atlas A2 / A3（主力卡） | 昇腾 950 / A5（新一代） | 昇腾 310P（推理兼容） |
| --- | --- | --- | --- |
| **`RUNTIME_CUSTOM_OPS`**（控制自编译算子库按需加载） | 四版本均默认支持 | `v0.30.0` / `v0.32.0rc` **未开启**；`v0.34.0` / `main` 已补回 | 按 310P 能力档案门控 |
| **`COMPATIBILITY_OP_IMPLEMENTATIONS`**（启动替换兼容算子） | 走标准树外算子表 | 走标准树外算子表 | 批量替换为 `_310p/` 下 `Ascend*310` 兼容子类 |
| **`WeightLayoutPolicy`**（权重显存排布策略） | 普通排布 ND / 按需转分形 NZ | 普通排布 ND / 原生块量化 | **强制分形（`FORCE_NZ`）**，统一重排为 16×16 分形布局 |
| **Triton 与片上缓存（UB）**（`triton_utils` 探测下界 `4 KiB`） | 片上缓存默认 `192 KiB` | 导入期须判 `HAS_TRITON` | 物理缓存仅 `128 KB`，常未安装 `triton-ascend` |
| **第二道运行闸门：`VLLM_BATCH_INVARIANT=1`** | 即使芯片支持，开启批不变模式后 `enable_custom_op()` 也强制返回 `False`（且惰性加载防过早启驱动），必须回退 `torch_npu.*` | 同左 | 同左 |

实际开发中，有两道跨代门控最容易让人栽跟头：

1. **昇腾 950（`AscendDeviceType.A5`）与自编译库惰性加载门控（`enable_custom_op()`）**
   千万不要在模块顶层直接 `import vllm_ascend.vllm_ascend_C`！因为直接导入自编译 C++ 扩展会过早唤醒底层的 **CANN RTS**（昇腾异构计算运行时调度组件），把当前进程能看到的 NPU 卡号提前锁死，导致后续多卡工作进程（Worker）无法再通过 `ASCEND_RT_VISIBLE_DEVICES` 动态重绑卡号。
   正确做法是在真正调用 `torch.ops._C_ascend.*` 之前，先调用 `enable_custom_op()` 并**检查它的布尔返回值**。这个函数一边做惰性加载，一边把守两道硬闸门：只要开启了要求“无论拼在多大批次（batch）里结果都完全一致”的**批不变确定性模式**（`VLLM_BATCH_INVARIANT=1`，见[批不变性](batch-invariance.md)），或者当前芯片的能力档案里没有 `HardwareCapability.RUNTIME_CUSTOM_OPS`，它都会直接返回 `False`、拒绝加载自定义库。若算子尚未注册，直接调用会报错。自行加载算子绕过检查，则无法保证批不变性。
   在 `v0.30.0` 里，昇腾 950（A5）的能力档案尚未放入 `RUNTIME_CUSTOM_OPS`（自定义算子库仍在适配期，后续 `v0.34.0` 与 `main` 已正式补回）。同一份 `v0.30.0` 代码里恰好藏着一正一反两个教科书案例：`AscendRMSNorm.forward_oot` 在带残差的分支里调了 `enable_custom_op()` 却没判断返回值，直接往下调用自定义库——在未启用/未注册自定义库的 950 环境下会触发导入或未注册算子报错，而在已编译自定义库却开启 `VLLM_BATCH_INVARIANT=1` 批不变模式的环境下则会静默绕过批不变门控（`v0.34.0` 起已修复）；而旁边的 `AscendGemmaRMSNorm.forward_oot` 则是标准示范——写成 `if enable_custom_op(): ... else: torch_npu.npu_add_rms_norm(...)` 双分支回退。

2. **昇腾 310P（`AscendDeviceType._310P`）的兼容算子表、强制分形排布与 Triton 守卫**
   老一代推理卡 310P 的硬件约束更紧，它的能力档案同时亮起两盏灯：一是开启 `COMPATIBILITY_OP_IMPLEMENTATIONS`，启动注册时自动把标准算子批量换成 `vllm_ascend/_310p/` 下的 `Ascend*310` 兼容子类；二是把权重排布策略设为 `WeightLayoutPolicy.FORCE_NZ`，强制把常规按行连续的 **ND** 权重重排成硬件矩阵核偏好的 16×16 **昇腾分形排布（`FRACTAL_NZ`）**。
   另外，310P 机器和纯 CPU 单元测试环境常常根本没装 `triton-ascend`，而且 310P 的片上向量缓存 UB 物理容量只有 `128 KB`（比 A2/A3 的 `192 KiB` 更小），某些老版本驱动甚至会返回一个像 `1` 这样的异常哨兵值。为此 `triton_utils.py` 专门设了 `4 KiB`（`4 * 1024`）作为合法探测下界，一旦探测失败或读到低于 `4 KiB` 的脏值就安全回退到 `192 KiB`（`192 * 1024`）。所以只要你的模块用到了 Triton 核，导入期和调用前都必须用 `if HAS_TRITON:` 守住并留好非 Triton 回退；需要用到 CANN 专属 Triton 原语（如 `insert_slice`）时，也要走 `triton_utils._resolve_triton_ascend_op` 屏蔽版本差异。

## 模型适配与算子接入常见报错核对

开发与上线排查时如果碰到报错，可以直接按现象对照下表定位（如需跨卡追踪首次报错的进程卡号 Rank，也可结合 [推理排障总纲](inference-troubleshooting.md) 复核）：

| 触发场景 / 报错现象 | 真实根因（`v0.30.0` 主基线） | 处置方式与规范写法 |
|---|---|---|
| **重复注册量化方案**：`ValueError: Scheme already registered for ...` | 两个实现类向全局 `_SCHEME_REGISTRY` 注册了相同的 `(quant_type, layer_type)` 键 | 检查 `@register_scheme` 装饰器冲突，拆分独立的 `quant_type` 标签或合并实现 |
| **950 或批不变模式直调自定义库**：`ImportError` / `AttributeError` / `RuntimeError`（未注册算子）或静默绕过 `VLLM_BATCH_INVARIANT=1` | `v0.30.0` 下 A5 未含 `RUNTIME_CUSTOM_OPS` 或开了 `VLLM_BATCH_INVARIANT=1`，`enable_custom_op()` 返回 `False`，而调用方未判返回值（如 `v0.30.0` `AscendRMSNorm` 残差路径）或绕过门控直调 | 严格遵循 `AscendGemmaRMSNorm` 范式，写成 `if enable_custom_op(): ... else: torch_npu.*` 双分支回退 |
| **无 Triton 环境导入即崩**：`RuntimeError: Triton op '...' cannot be resolved because HAS_TRITON is False` | 310P 或纯 CPU 单测环境未安装 `triton-ascend`，代码未守卫就直接导入或调用 `_resolve_triton_ascend_op` | 模块导入和运行调用前统一加 `if HAS_TRITON:` 守卫，并提供 `torch_npu` 或纯 PyTorch 回退 |
| **开图模式构图或捕获失败**：`There was no fake impl registered for ...` 或 `torch.npu.graph` 捕获异常 | 构图追踪缺 Meta / `fake_impl` 形状推导；或虽补齐了 `FakeTensor` 推导，但真实核函数包含捕获流不允许的主机同步与拷贝 | AscendC 按 `csrc/torch_binding_meta.cpp` 补 Meta，Python/Triton 经 `direct_register_custom_op(..., fake_impl=...)` 补假实现；运行期另核对 [ACL Graph](acl-graph.md) 捕获安全边界 |
| **改了 `csrc/` 源码但 CI 编译产物没生效** | 增量构建缓存（`csrc/cmake/func.cmake`）未同步更新对应算子的源文件、生成输入或构建配方缓存键，命中了旧动作缓存 | 变更 `csrc/` 算子输入或编译参数时，在同一次提交里同步更新 CMake 缓存身份参数 |
| **多卡启动卡号绑定失效** | 在 `torch.npu.set_device()` 之前顶层导入了 `vllm_ascend.vllm_ascend_C`，提前唤醒 CANN RTS 锁死了可见卡列表 | 移除模块顶层导入，统一在首次执行前通过 `enable_custom_op()` 惰性触发加载 |

## 对照源码

### 最小接入骨架

```python
# 1. 登记新架构（仅上游缺失或确需昇腾覆写时写入 vllm_ascend/models/__init__.py）
from vllm import ModelRegistry
ModelRegistry.register_model(
    "MyCustomForCausalLM",
    "vllm_ascend.models.my_custom:AscendMyCustomForCausalLM",
)

# 2. 权重前缀映射（优先复用上游 WeightsMapper，丢弃无用键时映射为 None）
from vllm.model_executor.models.utils import WeightsMapper
mapper = WeightsMapper(
    orig_to_new_prefix={"rot.": f"model.layers.{self.config.num_hidden_layers}.rot."}
)

# 3. 量化方案注册（按 (quant_type, layer_type) 写入全局方案表）
from vllm_ascend.quantization.methods.registry import register_scheme
@register_scheme("MY_QUANT", "linear")
class MyQuantLinearScheme:
    ...

# 4. 自定义算子双分支安全回退（兼容 950 / 批不变模式）
from vllm_ascend.utils import enable_custom_op
if enable_custom_op():
    out = torch.ops._C_ascend.my_fused_op(x)
else:
    out = torch_npu.npu_rms_norm(x, weight, eps)[0]
```

### 核验结论与口径说明

- **模型、权重与量化注册**：插件通过 `vllm_ascend/models/__init__.py` 调用 `ModelRegistry.register_model` 批量登记昇腾定制与覆写模型[C1]；权重前缀改名与丢弃复用上游 `WeightsMapper`[C11]，同文件 `deepseek_mtp.py` 同时示范了 `AscendDeepSeekMTP` 迁移 `"rot."` 与 `AscendGlmMoeDsaForCausalLM` 将 `"rot."` 置 `None` 丢弃两种写法[C2]；量化端通过 `quant_model_description.json` 与 `create_weights` / `process_weights_after_loading` / `apply` 三步生命周期解耦配置与实现[S15]，再经 `@register_scheme` / `get_scheme_class` 按 `(quant_type, layer_type)` 查表[C3]。
- **OOT 拦截与三条算子路径**：`register_ascend_customop()` 汇总 `REGISTERED_ASCEND_OPS`，检测到 310P 的 `COMPATIBILITY_OP_IMPLEMENTATIONS` 时批量替换兼容子类，再循环调用上游 `CustomOp.register_oot`[C5][C12]。`enable_custom_op()` 负责惰性加载与 `VLLM_BATCH_INVARIANT` / `RUNTIME_CUSTOM_OPS` 双闸门[C4]，`HardwareProfile` 统一定义 310P（`FORCE_NZ`）与 A5（`v0.30.0` 未含 `RUNTIME_CUSTOM_OPS`）能力档案[C8]。`layernorm.py` 中 `AscendRMSNorm` 与 `AscendGemmaRMSNorm` 构成了 `v0.30.0` 残差路径无保护与双分支回退的正反对照[C6]。AscendC 接入遵循官方文档五步法（含 `csrc/build_aclnn.sh`）、`csrc/torch_binding_meta.cpp` Meta 形状推导及 L0/L1 增量构建缓存契约[C9][S13][S14]；Python/Triton 自定义算子经 `direct_register_custom_op(..., fake_impl=...)` 补齐假实现[C10]，并在 `triton_utils.py` 中受 `HAS_TRITON`、`4 KiB` 探测下界及 `192 KiB` 默认回退保护[C7]。
- **口径界定**：上述接口注册链、能力位集合与 `4 KiB` / `192 KiB` / `128 KB` 常量均按 `v0.30.0`（`c09d3e20` + `vllm@ced6857a`）源码静态核对[D]；自研融合核相比 `torch_npu` 组合的实际加速收益取决于算子形状、带宽与驱动版本，须以同配置真机性能剖析为准[I]。

### 源码位置

- **模型、权重与量化入口**：`vllm_ascend/models/__init__.py`、`vllm_ascend/models/deepseek_mtp.py`、`vllm/model_executor/models/utils.py`、`vllm_ascend/quantization/methods/registry.py`、`docs/source/developer_guide/Design_Documents/quantization.md`。
- **OOT 注册、硬件档案与三条路径**：`vllm_ascend/utils.py`、`vllm/model_executor/custom_op.py`、`vllm_ascend/device/hardware_profile.py`、`vllm_ascend/ops/layernorm.py`、`vllm_ascend/ops/triton/triton_utils.py`、`vllm_ascend/ops/register_custom_ops.py`、`csrc/torch_binding_meta.cpp`、`docs/source/developer_guide/Design_Documents/add_custom_aclnn_op.md`、`docs/source/developer_guide/Design_Documents/persistent_csrc_build_cache.md`。
