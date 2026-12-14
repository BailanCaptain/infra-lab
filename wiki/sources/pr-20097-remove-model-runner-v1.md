---
id: pr-20097-remove-model-runner-v1
title: 'PR #20097 与 #22244：彻底移除 Model Runner V1 及遗留 EPLB 实现'
type: pr
origin: direct
summary: >-
  归档 vllm-ascend 退役一代模型运行器的两笔收官提交：PR #20097 物理删除 4.46 万行 V1 运行器与开关代码，PR #22244 清空 6,007 行遗留 V1 EPLB；梳理从 v0.30.0 默认 V1、v0.32.0rc 切默认留兜底到 v0.34.0 及 main 物理删除与启动硬报错的迁移边界。
aliases:
  - PR #20097
  - PR #22244
  - Remove Model Runner V1
  - Model Runner V1 移除
  - Model Runner V1 退役
  - VLLM_USE_V2_MODEL_RUNNER=0 报错
  - draft_window_size 移除
  - enable_block_verify 移除
chapters:
  - '03'
  - '08'
order: 10
sources:
  - 'https://github.com/vllm-project/vllm-ascend/pull/20097'
  - 'https://github.com/vllm-project/vllm-ascend/pull/22244'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L42'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L509-L517'
  - 'vllm-ascend@8b228fa5:vllm_ascend/mrv2_utils.py#L64-L135'
  - 'vllm-ascend@8b228fa5:vllm_ascend/worker/worker.py#L148-L158'
  - 'vllm-ascend@8b228fa5:vllm_ascend/worker/worker.py#L595-L611'
  - 'vllm-ascend@7f89bbb5:release_notes/fragments/20097.yaml#L1-L21'
  - 'vllm-ascend@7f89bbb5:vllm_ascend/worker/worker.py#L682-L697'
  - 'vllm-ascend@7f89bbb5:vllm_ascend/_310p/worker_310p.py#L51-L65'
  - 'vllm-ascend@7f89bbb5:vllm_ascend/xlite/xlite_worker.py#L25-L31'
  - 'vllm-ascend@7f89bbb5:vllm_ascend/ascend_config.py#L291-L333'
  - 'vllm-ascend@7f89bbb5:vllm_ascend/platform.py#L1269-L1341'
  - 'vllm@62d4bc3c:vllm/platforms/interface.py#L1475-L1493'
  - 'vllm-ascend@9228f19e:vllm_ascend/worker/worker.py#L682-L697'
  - 'vllm@c410543d:vllm/platforms/interface.py#L1523-L1541'
verified:
  - releases/v0.34.0
  - main
evidence: C
relations:
  - to: model-runner-v2
    kind: builds-on
    note: 'PR #20097 物理删除 V1 后，昇腾 NPU 唯一保留的常驻设备缓冲执行架构见 Model Runner V2 机制页'
  - to: npu-model-runner
    kind: builds-on
    note: 理解 v0.30.0 正式版默认一代 NPUModelRunner（MRV1）的两段执行与宿主重排边界，才能看懂为何最终要整体退役
  - to: v030-release-baseline
    kind: builds-on
    note: 从 v0.30.0 正式版升级至 v0.32.0rc、v0.34.0 与 main 时的全局破坏性变更与迁移核对清单见基线升级页
  - to: eplb
    kind: builds-on
    note: 'PR #22244 清理一代独立 EPLB 调度与策略代码后，MoE 专家负载均衡统一由 V2 接入上游控面与异步迁移实现'
contradicts: []
updated: '2026-12-03'
---

## 为什么要彻底删掉 Model Runner V1？

在每张昇腾 NPU 卡上，真正接住调度计划、把输入张量整理好送进模型前向、再完成采样和投机草拟的核心执行引擎，叫作 **Model Runner（模型运行器）**，它驻留在每张卡对应的 **Worker（卡内工作进程）** 里。过去很长一段时间，社区同时养着两套模型运行器：一套是每步在主机 CPU 侧重排输入数组、把整套状态攥在单体大类里的一代运行器（**Model Runner V1 / MRV1**，见[一代 NPUModelRunner](../concepts/npu-model-runner.md)）；另一套则是把请求行固定在显存常驻缓冲里、原生配合异步调度与模块化插件的二代运行器（**Model Runner V2 / MRV2**，见[Model Runner V2](../concepts/model-runner-v2.md)）。

双引擎并存就像一条高速公路同时维护两套完全不同的收费站系统：每上一项新特性——无论是异步调度、预填充上下文并行（PCP），还是混合专家模型（MoE）的动态专家负载均衡（**EPLB**，把热点专家权重的副本动态搬到较空闲的卡上以消除木桶效应）——开发者都得在 V1 和 V2 里各写一套适配与单测，甚至还要为旧运行器单独维护采样器、块表、输入批和性能剖析埋点。更糟的是，只要兜底退路还留着，线上脚本就会继续挂着 `VLLM_USE_V2_MODEL_RUNNER=0`，把本该修在 V2 上的问题悄悄藏回即将停止演进的旧代码里。

因此，在 V2 已经覆盖绝大部分生产场景后，`vllm-ascend` 用两笔标志性的清理提交给这段双轨过渡期画上了句号：

- **PR `#20097`（合并于 2026-11-09）**：物理删除 V1 运行器本体、V1 专属采样包、V1 补丁与选择开关，共改动 **222 个文件（新增 598 行、净删 44,615 行）**。
- **PR `#22244`（合并于 2026-11-27）**：清理残留在仓库里的 V1 独立 EPLB 实现及跨模块分支，共改动 **132 个文件（新增 296 行、净删 6,007 行）**。两笔提交均已完整合入 `releases/v0.34.0` 与当前 `main`。

## 三步过渡：从默认 V1、双轨切默认到物理清场

为了不让生产集群在一次版本升级里突然踩空，`vllm-ascend` 没有在 V2 刚成型时就一刀切，而是走完了清晰的三级台阶（完整四版本升级总览另见 [v0.30.0 正式版升级与避坑清单](../concepts/v030-release-baseline.md)）：

| 演进阶段 | 默认运行器 | `VLLM_USE_V2_MODEL_RUNNER` 行为 | 代码结构与兜底机制 |
|---|---|---|---|
| **第一步：`v0.30.0`（默认 V1）** | Model Runner V1 | 未设置时固定返回 `False` 走 V1；显式设为 `1` 才切到 V2 | `worker.py` 启动时直接导入旧 `model_runner_v1.py`，按开关分流到 `worker/v2/model_runner.py` |
| **第二步：`v0.32.0rc`（切默认 V2，留隔离兜底）** | Model Runner V2 | 未设置时默认走 V2；显式设 `0` 仍可强制回退 V1 | V1 被打包隔离进 `worker/v1/` 并改用惰性工厂（只在真走 V1 时才导入）；命中 7 项 V2 黑名单（如视觉编码器录图、`draft_window_size`、`suffix`/`ngram`/`draft_model` 投机、`DFlash2` 非 eager 录图、`p-eagle` 并行草拟）时自动打告警并回退 V1 |
| **第三步：`v0.34.0` 与 `main`（物理删 V1，单轨统一）** | 仅剩 Model Runner V2 | 显式设 `0`（或任何非 `"1"` 值）**启动即硬报错中止**；设 `1` 只打一条冗余告警提示可删掉该变量 | `worker/v1/`、`sample/`、`ops/triton/v1/` 与 `eplb/` 全部物理删除；`NPUWorker`、`NPUWorker310`（昇腾 310P 推理卡工作进程）和 `XliteWorker`（轻量执行引擎工作进程）全部无条件直连 V2 运行器 |

这里有一个容易在排障时看错的衔接细节：PR `#20097` 刚合入时，因为配套的上游 `vLLM` 还在过渡期，`vllm-ascend` 曾临时在 `mrv2_utils.py` 里保留了一层兼容垫片（始终对外报 V2，并亲自拦截 `VLLM_USE_V2_MODEL_RUNNER=0`）。到了 `v0.34.0`（配套上游 `vLLM` 也正式删掉了 V1）及当前 `main`，连这层兼容垫片都功成身退了——启动期对 `VLLM_USE_V2_MODEL_RUNNER=0` 的硬报错由上游平台入口 `Platform.validate_environ()` 统一承接，直接抛出 `ValueError` 并提示取消设置该环境变量。

## PR #20097 与 #22244 具体删掉了什么、留下了什么？

### PR #20097：拆除 V1 运行器骨架与一切可达入口

PR `#20097` 不只是删了一个文件，而是把所有挂在 V1 上的外围生态一并摘除，同时小心保住了 V2 仍要用的底层算子：

- **三类 Worker 全部单轨直连 V2**：物理删除 `vllm_ascend/worker/v1/` 下整整 27 个模块（含 310P、Xlite 的 V1 运行器与 V1 投机解码草拟器），以及仅继承 V1 草拟器的 `_310p/spec_decode/`。`NPUWorker`、`NPUWorker310` 与 `XliteWorker` 不再做分支判断，直接构造各自对应的 V2 运行器（纯多模态视觉编码模型仍由上游 `MMEncoderModelRunner` 承接）。
- **清理 V1 专属采样、状态与补丁**：删除 `vllm_ascend/sample/`、`_310p/sample/`、`ops/triton/v1/`、`patch/worker/patch_v1/`，以及旧的 `worker/block_table.py` 和 `worker/npu_input_batch.py`。在 V2 里，块表（Block Table，把请求的逻辑 token 位置映射到显存物理块号的查表结构）与输入批由 `worker/v2/` 下的轻量昇腾子类直接对接上游 V2 实现。
- **精准保留 Mamba 混合架构的关键 Triton 核**：虽然 `ops/triton/v1/` 整目录删除，但 Mamba 混合状态模型在开启前缀缓存（Prefix Caching，复用相同开头历史计算结果）时，V2 仍需要昇腾定制版 `postprocess_mamba_fused_kernel`（基于 Triton 编写的融合后处理算子）。因此 PR `#20097` 将它单独迁入 `ops/triton/mamba/postprocess.py`，确保混合模型开启前缀缓存时不会退化。
- **性能剖析器（Profiler）符号重指 V2**：服务化性能采集配置里原本盯着的 `GPUModelRunner._pool` 与 `Sampler.forward` 被无感改指向 V2 对应的 `GPUModelRunner.pool` 与 `Sampler.__call__`（保持报表展示名不变，避免下游监控看板断链），同时剔除了 V2 中已不存在的三个 V1 专属函数埋点。
- **删掉 V1 专属配置与废弃校验**：移除 `additional_config.draft_window_size`（原用于控制 V1 投机草拟窗口），严格模式配置解析现在会直接将其当作未知字段报错；投机解码（Speculative Decoding，先由小草稿快速猜多个 token 再由大模型一次并行验证的加速机制）中的 **Block Verify（块级验证）** 仅存在于 V1，因此在 V2 中显式开启 `rejection_sampler_config.enable_block_verify` 会直接报错，引导改用 V2 已支持的 **Entropy Verify（基于预测分布熵的验证）**；仅 V1 支持的 `suffix`、`custom_class` 以及搭配 `parallel_drafting` 的 EAGLE 草拟也在启动期直接拒绝。

### PR #22244：清空遗留的 V1 独立 EPLB 实现

在 PR `#20097` 删完运行器本体两周多以后，PR `#22244` 完成了第二波大扫除：过去一代运行器自己造了一整套独立于上游的专家负载均衡系统（位于 `vllm_ascend/eplb/`，包含独立调度器、多套均衡策略如 `flashlb`/`swift_balancer`、独立搬运线程、非守护进程执行器补丁与独立指标采集）。

PR `#22244` 将整个 `vllm_ascend/eplb/` 目录、非守护进程执行器补丁（`patch_multiproc_executor.py`）、冗余的 `MoeRouterInput.log2phy` 与跨层 `dynamic_eplb` 标记彻底清理干净。清理之后，昇腾上的专家负载均衡统一走 **Model Runner V2 + 上游 EPLB 控面**（见 [EPLB 专家负载均衡](../concepts/eplb.md)）：`additional_config.eplb_config` 只保留 V2 真正生效的扩展字段（`mode` 支持 `dynamic`/`static`、`load_collection_phase`、`expert_placement_path` 与 `stair_config`），动态异步迁移通信器限定为 `torch_gloo` 或昇腾高速互联传输层 `hixl`，遇到历史脚本残留的旧 V1 EPLB 字段时会明确打印告警并忽略，避免静默误导。

## 生产边界与防坑速查表

从 `v0.30.0` 或 `v0.32.0rc` 升级至 `v0.34.0` / `main` 时，最容易在启动期触发硬报错或行为变更的五类配置如下（也可用交互式[配置体检器](#/tools?tab=doctor)做四版本一键排查）：

| 场景 / 旧配置 | `v0.34.0` 与 `main` 下的实际结果 | 正确迁移做法 |
|---|---|---|
| 脚本里仍设 `VLLM_USE_V2_MODEL_RUNNER=0` | 启动期由上游 `Platform.validate_environ()` 直接抛出 `ValueError` 中止 | 彻底删除该环境变量；若曾依赖 V1 规避某项缺陷，须排查是否已在 V2 修复 |
| 脚本里仍设 `VLLM_USE_V2_MODEL_RUNNER=1` | 正常走 V2，但每次启动都会打印一条冗余告警 | 建议清理掉该环境变量，保持启动脚本干净 |
| `additional_config` 残留 `draft_window_size` | 严格配置模型拒绝未知键，启动直接报错 | 直接删除 `draft_window_size`，该参数仅对已删除的 V1 草拟窗口生效 |
| 开启 `rejection_sampler_config.enable_block_verify=true` | `RejectionSamplerConfig._validate()` 抛出 `ValueError` | 改为 `enable_entropy_verify=true`，或关闭该项恢复默认拒绝采样 |
| 沿用旧版 V1 EPLB 参数（如旧策略名/旧动态字段）或仅 V1 支持的投机模式（`suffix`、`custom_class`、EAGLE+`parallel_drafting`） | 旧 EPLB 字段被 `_validate_eplb_config` 告警并过滤；仅 V1 的投机配置在启动校验期被拒 | 改用 `--enable-eplb` 搭配 V2 支持的 `mode`/`load_collection_phase`/`expert_placement_path`/`stair_config` 及 `torch_gloo`/`hixl` 通信器；投机解码改用 V2 已支持的方案（如 MTP / EAGLE 常规路径） |

## 对照源码

- **两笔收官 PR 记录**：PR `#20097`（删除 Model Runner V1 本体、开关、采样与测试，改动 222 文件、删 44,615 行）与 PR `#22244`（清理残留 V1 `eplb/` 目录、策略、执行器补丁与冗余路由字段，改动 132 文件、删 6,007 行）。[S1][S2]
- **第一步 `v0.30.0`（`c09d3e20`）默认 V1**：`patch_use_v2_model_runner.py` 覆写 `VllmConfig.use_v2_model_runner`，未设 `VLLM_USE_V2_MODEL_RUNNER` 时返回 `False`；`worker.py` 据此默认构造 `model_runner_v1.py` 的 `NPUModelRunner`，设为 `1` 才切入 `worker/v2/model_runner.py`。[C3][C4]
- **第二步 `v0.32.0rc`（`8b228fa5`）切默认 V2 并留 V1 隔离兜底**：`mrv2_utils.py` 将未设环境变量时的默认运行器切换为 V2，维护 7 项 `_v2_blacklist` 自动回退 V1 并继续接受 `VLLM_USE_V2_MODEL_RUNNER=0`；`worker.py` 将旧运行器隔离至 `worker/v1/` 并用 `_V1ModelRunnerFactory` 惰性导入。[C5][C6][C7]
- **第三步 `v0.34.0`（`7f89bbb5` + `vllm@62d4bc3c`）物理删除与启动期硬校验**：
  - 官方破坏性变更发布片段 `release_notes/fragments/20097.yaml` 明确列出移除 V1、`VLLM_USE_V2_MODEL_RUNNER=0` 启动失败、移除 `enable_block_verify` 与 `draft_window_size`。[S8]
  - `worker.py`、`_310p/worker_310p.py` 与 `xlite/xlite_worker.py` 全部无条件构造各自 V2 运行器，不再存在 V1 分支与 `worker/v1/` 目录。[C9][C10][C11]
  - `ascend_config.py` 收敛 `EplbConfig` 至 V2 字段并在 `RejectionSamplerConfig._validate()` 中对 `enable_block_verify=True` 抛 `ValueError`；`platform.py` 的 `_validate_eplb_config()` 过滤并告警旧 V1 EPLB 字段，限定动态异步通信器为 `torch_gloo` 或 `hixl`。[C12][C13]
  - 上游 `vllm/platforms/interface.py` 的 `Platform.validate_environ()` 接管环境变量校验：遇到 `VLLM_USE_V2_MODEL_RUNNER` 非 `"1"` 值直接抛 `ValueError` 中止，遇到 `"1"` 打印冗余告警（属升级破坏性边界，迁移脚本必须删掉 `=0`）。[C14][!]
- **当前 `main`（`9228f19e` + `vllm@c410543d`）**：延续单轨无条件构造 V2 `NPUModelRunner` 与上游 `VLLM_USE_V2_MODEL_RUNNER=0` 启动硬拒绝。[C15][C16]
