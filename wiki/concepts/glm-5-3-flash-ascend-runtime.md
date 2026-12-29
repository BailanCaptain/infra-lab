---
id: glm-5-3-flash-ascend-runtime
title: GLM-5.3-Flash 分册六：昇腾平台接线、运行器两步步进与图编译实录
type: concept
origin: direct
summary: >-
  解剖双机 16 卡 GLM-5.3-Flash 在 vllm-ascend 昇腾执行层的端到端运行时账本，涵盖 640 块豁免与 19 进程 Patch、双试跑显存三扣减、R1 两步步进、34 层 KDA 与 11 层稀疏 MLA 算子及 7 档 ACLGraph。
aliases:
  - GLM 昇腾运行器与算子
  - GLM 显存三扣减与图捕获
  - GLM NPUModelRunner 与 ACLGraph
  - GLM 平台接线与绑核
chapters:
  - '09'
order: 160
sources:
  - 'https://github.com/vllm-project/vllm-ascend/blob/0576b6471c7a35707920a665352391d33c77451c/docs/source/tutorials/models/GLM5.3-Flash.md'
  - 'vllm-ascend@db701c1f:vllm_ascend/platform.py#L750-L920'
  - 'vllm-ascend@db701c1f:vllm_ascend/patch/platform/__init__.py#L1-L57'
  - 'vllm-ascend@db701c1f:vllm_ascend/patch/worker/__init__.py#L1-L89'
  - 'vllm-ascend@db701c1f:vllm_ascend/worker/worker.py#L220-L380'
  - 'vllm-ascend@db701c1f:vllm_ascend/worker/model_runner_v1.py#L1-L160'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/register_custom_ops.py#L1-L160'
  - 'vllm-ascend@db701c1f:vllm_ascend/compilation/acl_graph.py#L1-L180'
  - 'vllm-ascend@db701c1f:vllm_ascend/compilation/compiler_interface.py#L1-L160'
  - 'vllm-ascend@db701c1f:vllm_ascend/cpu_binding.py#L1-L160'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L1-L140'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L680-L704'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L787-L828'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/model.py#L296-L357'
  - 'https://www.modelscope.cn/models/Eco-Tech/GLM-5.3-Flash-w8a8/resolve/9e55cbc8e2b19e20c63b08b916d2582f25a22504/quant_model_description.json'
  - 'https://www.modelscope.cn/models/Eco-Tech/GLM-5.3-Flash-w8a8/resolve/3121f187149ef2defa15f2b28adad10e272681d9/quant_model_description.json'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/model.py#L170-L221'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kda.py#L385-L395'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/router/gate_linear.py#L80-L106'
  - 'vllm@62d4bc3c:vllm/parser/glm47_moe.py#L149-L163'
  - 'vllm@62d4bc3c:vllm/parser/glm47_moe.py#L280-L298'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1318-L1332'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/acl_graph.py#L293-L325'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kda.py#L516-L527'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/model.py#L1134-L1145'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L398-L410'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L480-L509'
  - 'vllm-ascend@4fdaeb39:docs/source/tutorials/models/GLM5.md#L1-L13'
  - 'vllm-ascend@4fdaeb39:docs/source/tutorials/models/GLM5.3-Flash.md#L17-L49'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L435-L453'
  - 'vllm-ascend@d9945916:vllm_ascend/models/glm5next/model.py#L613-L628'
  - 'vllm-ascend@d9945916:vllm_ascend/models/glm5next/mtp.py#L89-L104'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L1143-L1182'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: vllm-ascend-overview
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash 的 A0-A4 异构插件接管清单、59 个运行期补丁与 A2 Dockerfile 离线补丁归档
  - to: vllm-platform-interface
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash 固定镜像 db701c1f 无条件拒答总显存查询、显式 8,192 预算与异构层内私有后端绑定案例
  - to: platform-plugin-registration
    kind: variant-of
    note: 本分册承接历史双机 GLM-5.3-Flash 的 2 组 5 入口清单、19 进程 76 次通用登记账与 Glm5Next 模型入口分工
  - to: npu-platform
    kind: variant-of
    note: 本分册承接 GLM 640 块豁免、index_topk dtype 覆写与 DP+PCP 拒检案例
  - to: ascend-patch-system
    kind: variant-of
    note: 本分册承接双机 19 进程 Patch 装载账与 platform/worker 补丁目录计数
  - to: npu-worker-lifecycle
    kind: variant-of
    note: 本分册承接双机 16 卡混合状态冷启动两遍逻辑遍历、128+8192 双试跑与主草分治录图实录
  - to: kv-cache-memory-profiling
    kind: variant-of
    note: 本分册承接 128+8192 双试跑、MLA/KDA 空元数据早退与 30.00 GiB/3855 块三项扣减账
  - to: prepare-inputs-flow
    kind: variant-of
    note: 本分册承接 5 组块表、3 套槽位方案、KDA 零假请求与 1+3=4 重排门槛
  - to: npu-model-runner
    kind: variant-of
    note: 本分册承接 R1 两步前向/采样交接、1.24 MiB 暂存三张量与 DP1 陪跑
  - to: ops-and-kernels
    kind: variant-of
    note: 本分册承接 mHC/W8A8/34 层 KDA/11 层稀疏 MLA/MC2 四套算子选路机制
  - to: op-to-ai-core
    kind: variant-of
    note: 本分册承接 GLM mHC 预混四路残差后全程落入无 residual 单参 npu_rms_norm 的路径对照
  - to: graph-mode-layer
    kind: variant-of
    note: 本分册承接 FULL_DECODE_ONLY 7 档宽度、五条回放判据与异构持久缓冲刷新
  - to: acl-graph
    kind: variant-of
    note: 本分册承接 7 档等宽投机整图、历史回放前同步与固定 GLM 视觉图缺协议边界
  - to: npugraph-ex
    kind: variant-of
    note: 本分册承接双机 A2 W8A8 四条本地融合规则门槛与 4–128 静态档位核对
  - to: cpu-binding
    kind: variant-of
    note: 本分册承接双机 16 Worker 本机设备号 0–7 亲和分池与跨节点扩池规则
  - to: inference-performance-walkthrough
    kind: variant-of
    note: 本分册承接场景 M 中 DP0 6048 token 拖宽 DP1 28 token 并跨 128 通信门槛案例
  - to: ascend-model-onboarding
    kind: variant-of
    note: 本分册承接 GLM5.md 同文件分叉（GLM-5 停服 / GLM-5.1 在护）与 GLM5.3-Flash 镜像核对
  - to: reading-vllm-ascend
    kind: variant-of
    note: 本分册承接跨仓库七站定位与 models/glm5_next.py 到 models/glm5next/ 的版本演进
  - to: ai-qos
    kind: variant-of
    note: 本分册承接双机 Atlas A2 GLM-5.3-Flash 不适用 A3 UB 交换机 AI QoS 工具的硬件与启动边界
  - to: low-precision-formats
    kind: variant-of
    note: 本分册承接双机 Atlas A2 GLM-5.3-Flash 采用 ModelSlim INT8 W8A8 而非原生 FP8 的格式与硬件边界
  - to: quantization
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash 逐层量化范围、42 层 MoE 17.72 GiB 专家账与 20.58 vs 20.81 GiB 快照对照
  - to: quantization-methods
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash 两份固定量化描述快照（9e55cbc8 vs 3121f187）与离线配方不可反推边界
  - to: device-memory
    kind: variant-of
    note: 本分册承接历史双机 GLM-5.3-Flash 的 20.58/20.81 GiB 语言子账、3,855/3,908 块预算与 54 MiB 索引器副本
  - to: batch-invariance
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash 的 48 vs 6,048 混批跨度、34 层 KDA 与 mHC 绕过 enable_custom_op() 门禁的批不变覆盖缺口
  - to: inference-correctness-troubleshooting
    kind: variant-of
    note: 对照双机 W8A8 的历史权重和上游 GLM 常驻思考模板的解析逻辑
  - to: vllm-ascend-for-rl
    kind: variant-of
    note: 本分册承接历史双机 GLM-5.3-Flash（db701c1f、TP8/DP2/EP16、W8A8）接入 RL rollout 换权重时的四道异构关卡
  - to: sleep-mode
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash 默认关闭睡眠模式、官方脚本含 expandable_segments:True 与 EP16 跨机全组协同休眠边界
  - to: netloader-guide
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash 官方冷启动不启用 NetLoader、EP16 两机不能互当供方及 HCCL_BUFFSIZE=1024 边界实录
  - to: lora
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash（EP16 + W8A8）未开 LoRA、历史文档不支持声明、ALLTOALL 绕开 MC2 改道及实测缺口
  - to: rfork
    kind: variant-of
    note: 本分册承接双机 16 卡 GLM-5.3-Flash（TP8/DP2/EP16、W8A8、MTP）的 RFork 32 租约、20.91 vs 20.58 GiB 两本账与约 38 KV 块保活推演
  - to: rfork-layout
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash W8A8 走先转布局再搬路径、两道 MoE 临时钩子均不命中及 132.09/136.0 MiB 索引器工作区排除推演
  - to: rfork-startup
    kind: variant-of
    note: 本分册承接双机 16 卡 GLM-5.3-Flash 32 会话独立加载、草稿不早退及 TP8 默认 INFO 仅打 4 行汇总的冷启动实录
  - to: glm-5-3-flash-two-node
    kind: builds-on
    note: 沿用双机 16 卡（TP8 / DP2 / EP16、W8A8）配置，展开昇腾平台与执行层全链路实录
  - to: engine-processes
    kind: variant-of
    note: 本分册承接双机 16 卡 GLM-5.3-Flash 的 20 角色进程与 19 进程补丁装载实录
  - to: vllm-v1-shape
    kind: variant-of
    note: 本分册承接双机 16 卡异构 GLM-5.3-Flash 的 20 进程协同、两步步进与空批次陪跑全案
  - to: one-request
    kind: builds-on
    note: 承接单请求主线第 3、4 站，展开 NPUModelRunner 步进、补丁接线与 7 档 ACLGraph 实录
  - to: concurrent-requests
    kind: builds-on
    note: 承接多请求并发场景下的 7 档 ACLGraph 补齐、空闲组 dummy batch 陪跑与 MRV2 执行入口
contradicts: []
updated: '2026-12-29'
---

标准同构模型（如 `Qwen3-8B`）只需一套通用注意力后端、一张块表与常规显存试跑；`GLM-5.3-Flash`（`12` 层稀疏 MLA、`34` 层 KDA、`mHC` 与 `3` 步 MTP）则几乎触动了 `vllm-ascend` 的每一处特殊分支。本分册沿用官方历史双机配方（`vllm@0fc695fc` + `vllm-ascend@db701c1f`，两台 Atlas 800 A2、`TP8 / DP2 / EP16`、`W8A8`，见[双机部署前提](glm-5-3-flash-two-node.md#部署前提)），按启动、试跑、步进、算子、图捕获与绑核六段建档。

## 冷启动插件接线、关键 Patch 与三项显存扣减

**1. `NPUPlatform` 的四项 GLM 特殊接线。** `vllm` 通过插件入口发现 `NPUPlatform` 后，在 `check_and_update_config` 里为 GLM 做了四处专门裁决：
- **放行 `640` 块长豁免**：普通昇腾部署默认把块长锁在 `128`，但混合稀疏注意力+KDA 模型需要把五组缓存对齐到公倍边界，平台因此对 GLM 豁免 `block_size = 640`；
- **索引器精度覆写**：历史快照 `db701c1f` 检测到稀疏索引器配置（`index_topk`）时强制校验/覆写对应缓存精度，防止与压缩潜向量字节步长错位；
- **拒绝 `DP > 1` 叠加 `PCP > 1`**：多数据并行与预填充上下文并行同时开启会被直接拦截；
- **调度预算与编译开关落定**：固定历史镜像 `db701c1f` 的 `get_device_total_memory()` 不分初始化前后一律抛 `NotImplementedError`（有别于 `v0.34.0` 初始化后放行的守卫式查询），上游捕错后若未显式配置会落回 `2,048` 小档；双机配方因此显式传入 `max_num_batched_tokens = 8,192`、`max_num_seqs = 32` 保留原值，并由平台接管图捕获与编译后端配置：

```wiki-diagram
file: platform-surface
```

**2. 双机 `19` 进程插件登记、`76` 次调用与 Patch 装载账。** 一套双机部署的运行态包含 **`20` 个核心角色进程**（含 `16` 个 Worker 守卡，不含 `node1` 驻留启动器与短命模型探测子进程）；在默认独立子进程（`spawn`）启动方式下，除仅转发负载统计的 DP 协调器外，**`1` 个前端 API 进程 + `2` 个引擎核心（EngineCore）进程 + `16` 个 Worker 进程 = `19` 个核心角色进程**各自加载一次通用插件组——历史镜像 `db701c1f` 的 `setup.py` 仅声明前两组共 `5` 个入口（`ascend` 平台入口 + `ascend_kv_connector`、`ascend_model_loader`、`ascend_service_profiling`、`ascend_model` 四个通用入口，未包含现役版本的 `ms_service_metric.providers` 服务指标组），4 个通用入口全放行时合计执行 **`19 × 4 = 76` 次**通用登记调用（平台插件则按各进程首次访问懒解析另计）。其中 `ascend_model` 只往模型注册表写入 `Glm5NextForConditionalGeneration` 主干与多词元预测草稿头（MTP）的类路径映射，不建层也不读权重，真正把每卡约 `20.58 GiB` 语言权重装进显存发生在 Worker 建好通信域之后。运行期共含 `59` 个 `patch_*.py` 文件，按职责分层注入：
- **`patch/platform/`**（前端、引擎、Worker 全部 `19` 个进程必装）：历史快照与演进中覆盖 `kv_cache_utils`、`mamba_config`、`config` 等核心补丁（在演进盘点里平台目录从早期约 `23/28` 项随上游合入持续收敛）；另需注意，历史双机的 A2 `Dockerfile.a2` 明确在镜像构建期应用了 Transformers 补丁，而仓库根目录的 `vllm_patch` 是否打进某份镜像须核对构建记录，不能当作已执行的运行时补丁；
- **`patch/worker/`**（仅 `16` 个 Worker 进程在设备初始化后装载）：覆盖执行器、采样、分布式通信与融合层补丁（约 `19(+1)/24` 项）；`patch_v2` 则是为 `Model Runner V2` 准备的新一代轻量化补丁集合（早期仅 `1/7` 项启用）。
- **沿 A0–A4 五站接管**：A0 启动期注入 `--quantization ascend` 并选定 `NPUWorker`；A1 入口期靠配置补丁与独立架构注册让 `vLLM 0.23.0` 识别 GLM 配置与类名；A2 调度期把逻辑块对齐为 `640` 并编出 `5` 个缓存组；A3 准备输入期把 full 组 `640` 逻辑块拆成 `640 ÷ 128 = 5` 个 `128` 内核块；A4 逐层前向全 `45` 层（`34` 层 KDA 线性注意力 + `11` 层稀疏 MLA，含 `42` 层主干 MoE 按 EP16 分摊到 16 张卡）均由昇腾包模型代码组织。

**3. 显存探测的 `128 + 8,192` 双试跑与三项显存扣减。** 启动期 `determine_available_memory` 用两轮假批（`profile_run`）量出激活峰值——第一轮按最大 decode 捕获宽 **`128`**（`32 × 4`）、第二轮按最大批预算 **`8,192`** 跑一次 eager 前向。试跑期间 `attn_metadata = None`，`12` 层稀疏 MLA（`11` 主干 + `1` MTP）与 `34` 层 KDA 都在层内直接走**空元数据早退分支**，跳过真实 KV 读写与图捕获依赖，只保留线性投影、MoE 与输出头的峰值激活。按单卡 `64.00 GiB`、`u = 0.85` 计，总预算 `54.40 GiB` 扣除 `3.4 GiB` 激活与运行期预留后，若按含视觉塔、MTP 辅助与量化元数据的完整权重假设 `21 GiB` 扣减，每卡可用 KV 池为 **`30.00 GiB` ≈ `3,855` 个逻辑块**（若仅扣除 `20.58 GiB` 语言权重子账、不另扣视觉塔等项，则对应 `30.42 GiB` ≈ `3,908` 块，两套口径区分见[两种块数](glm-5-3-flash-two-node.md#两种块数各在什么时候用)）。而在 `u = 0.85` 之外留出的 **`15%`（`9.60 GiB`）表外余量**，则负责兜底 **`54 MiB`** 索引器 FP32 副本以及 **`7` 档 decode 整图**的捕获显存：

```wiki-diagram
file: kv-cache-memory-profiling-flow
```

## 输入打包、NPUModelRunner 两步步进与逐层算子映射

**1. 准备输入：五组块表、三套槽位与 `1 + 3 = 4` 重排门槛。** 每步开始前，`NPUModelRunner` 要把调度计划整理成设备张量，GLM 在这里有三处异于普通单组模型的特例：
- **五组块表与三套槽位映射（slot mapping）**：一份公共批次底稿要分别映射到 `1` 个 full 组（MLA 潜向量 + 压缩索引器 K）、`1` 个尾状态组与 `3` 个 KDA 组，共维护 **`5` 套块表**与 **`3` 套槽位索引方案**；
- **KDA 零假请求边界**：补齐静态图档位时，普通注意力可以塞进虚拟假请求，但 KDA 递推状态不允许无对应槽位的假请求乱写，必须在填充行里保持状态索引受控；
- **批次重排门槛 `1 + 3 = 4` 与 `DP1` 空跑**：开启 `3` 步 MTP 后，单条纯 decode 请求占 `1 + 3 = 4` 个 token 位，因此区分 decode 与 prefill 的重排判定门槛抬升至 **`4`**；当 `DP1` 本步没有收到任何请求时，其 `8` 个 Worker 仍须走 `_dummy_run` 构造对齐假批，与 `DP0` 一起跨过 `EP16` 的 MoE 集合通信：

```wiki-diagram
file: prepare-inputs-code-flow
```

**2. `NPUModelRunner` 两步步进与 R1 交接账。** 每步由引擎向 Worker 严格交替发起两次远程调用——`execute_model`（前向到 logits 暂存 `ExecuteModelState`）与 `sample_tokens`（取出状态、采样与 MTP 草拟）。以 4-token 短请求 `R1`（落 `DP0`）为例：
- **第 1 步（prefill）**：拼出 `4` 行（位置 `0–3`）、仅选第 `3` 行过 `lm_head`（8 卡各算 `19,360` 词经 AllGather 拼成 `[1, 154880]`），含 prefill 走 eager；采样出首词 $y_0$ 后，MTP 第 `45` 层连跑 `3` 遍 eager 猜出 $d_1, d_2, d_3$；
- **第 2 步（首个 decode，验证 `1 + 3 = 4` 位置）**：命中已捕获的 `4`-token 整图，`4` 行全过 `lm_head` 产出 `[4, 154880]`。此时单槽位 `ExecuteModelState` 暂存的三大核心张量（logits `[4, 154880]` BF16 计 `1,239,040 B` + 全部隐藏向量 `[4, 4096]` BF16 计 `32,768 B` + 选中隐藏向量 `[4, 4096]` BF16 计 `32,768 B`）逻辑体积合计 **`1,304,576 B ≈ 1.24 MiB`**；拒绝采样核验 `1–4` 个新词后，因主干含 `34` 层 KDA，Runner 在侧流记录本步接受数供第 3 步挑选对应候选状态续算：

```wiki-diagram
file: npu-model-runner-fig-glm-two-step
```

**3. 逐层四套算子选路机制。** 一个 token 穿过 `GLM-5.3-Flash` 的解码层会同时经过**模型硬编码、CustomOp 替换表、量化方法与注意力后端**四套分派机制：
- **mHC 残差混合**：入口 `npu_hc_pre_v2` 与出口 `npu_hc_post` 直接在模型文件里写死调用仓库自编译扩展，不经替换表；输入归一化由 `CustomOp` 换成 `torch_npu.npu_rms_norm`；
- **动态 W8A8 与浮点分流**：KDA 的 `q/k/v/o` 与门控投影显式保持 BF16 浮点，接入量化的稀疏 MLA 与 MoE 线性层才走 `npu_dynamic_quant` + `npu_quant_matmul`（权重预转 **NZ 格式**，即昇腾 Fractal_NZ 分形块排布）；
- **34 层 KDA 与 11 层稀疏 MLA**：KDA 先走宽 `4` 因果短卷积，prefill 硬依赖自编译 `kda_gate_cumsum` 与 `chunk_kda_fwd`（缺失直接抛 `RuntimeError`，无 PyTorch 回退），decode 与投机验证走融合递推算子；11 层稀疏 MLA 在历史镜像由层内直报 `AscendIndexerKPoolMLABackend`（`v0.34.0` 走通用后端表命中 `AscendSFABackend`），最终下发 CANN 的 `aclnnSparseFlashAttention`；
- **MoE 分发合并**：满足 `EP >= 16`、每卡专家 `<= 24` 与对齐 token `<= 128` 走 `torch_npu` MC2 融合分发/合并，超宽退回 AllGather 路径。先从单层纵向流看四套选路机制怎样接力穿过第 3–44 层：

```wiki-diagram
file: ops-and-kernels-fig-glm-layer-ops
```

再把 W8A8 量化线性层、34 层 KDA、11 层稀疏 MLA 与 MoE 四类特殊层的实际算子链与自编译硬依赖并排展开对照：

```wiki-diagram
file: ops-and-kernels-fig-special-layers
```


## 持久缓冲刷新、ACLGraph 分档捕获与 npugraph_ex 图融合

**1. `FULL_DECODE_ONLY` 的 `7` 档宽度与五条回放判据。** 双机官方命令在 `--compilation-config` 中显式选定 `cudagraph_mode: "FULL_DECODE_ONLY"`（仅整齐 decode 录整图，prefill 与混合步走 eager）并手写 **`7` 档捕获宽度：`4, 8, 16, 32, 64, 96, 128`**。开启 `3` 步 MTP 后每条 decode 请求每轮占 $1 + 3 = 4$ 位，单 DP 组并发上限 `32` 条对应最大档：

$$T_{\max} = N_{\text{seq}} \times (1 + k_{\text{draft}}) = 32 \times (1 + 3) = \mathbf{128\text{ 个 token 位}}$$

`7` 档正好严丝合缝覆盖 `1, 2, 4, 8, 16, 24, 32` 条并发请求；而 MTP 草稿层配了 `enforce_eager: true`，三遍草拟按实宽走 eager。运行期每步必须按序全过**五条判据**才触发整图回放：① 全批请求的提示词都已算完（无任何 prefill）；② 本轮最宽请求恰为 `4` 个 token 位；③ 总 token 数正好等于 $4 \times \text{请求数}$；④ 总数不超过 `128`；⑤ 另一台机器的 `DP` 组同样通过前四条（跨 DP 模式按 `NONE < PIECEWISE < FULL` 取较低值，任一组混进 prefill 都会把两组一起压回 eager）：

```wiki-diagram
file: graph-mode-layer-fig-five-gates
```

**2. 异构持久缓冲原地刷新与历史回放前同步。** 常规单后端模型可走侧流事件刷新已录图参数，而 `GLM-5.3-Flash` 的稀疏 MLA 与 KDA 均不走通用侧流刷新入口，而是由各后端直接原地刷新固定地址的持久设备缓冲：主稀疏 MLA 引用公共块表/槽位切片；压缩索引器通过 `copy_` 或 `out=` 刷新预分配缓冲；KDA 在整齐投机 decode 分支原地更新状态索引、掩码、查询起点与已接受数。在历史镜像 `db701c1f` 的 `ACLGraphWrapper.__call__` 中，未开启 `enable_enpu`（昇腾增强型图回放模式开关）且非合并 **EAGLE**（特征层轻量草稿头投机解码）的 `FULL` 路径会在 `replay()` 之前先同步当前流，防止异步调度下 Host 原地覆写第 $i-1$ 步尚在读取的持久缓冲。另需注意：历史固定 GLM 镜像的多模态类（及其旧 GLM4V 父类）未实现视觉图协议，不可套用视觉编码器图捕获。

**3. `npugraph_ex` 与四条本地融合规则的独立核对。** 双机配方选定纯整图 `FULL_DECODE_ONLY` 后，默认保持外部编译后端 `npugraph_ex` 开启、`static kernel` 关闭（若显式开启 `static kernel`，按 $1+3=4$ 至 $32 \times 4 = 128$ 的闭区间正好覆盖全部 `7` 档）。但在双机 A2 W8A8 上，切忌把“开了图模式”等同于“四条本地融合规则全部命中”：
- **归一化接量化（`fuse_norm_quant`）**：mHC 主干先算 `npu_hc_pre_v2` 再做不带残差的纯 RMSNorm，不构成“残差加 + RMSNorm → 量化”拓扑，且旧版纯 RMSNorm 候选仅面向 **MX 量化**（微缩放块浮点量化）；
- **Q/K 归一化接 RoPE（`fuse_qknorm_rope`）**：规则检查上游 `Attention` 层的首层头长，主干采用稀疏 MLA 与 KDA 时须以实际注册上下文为准；
- **历史 All-Reduce 接归一化**：旧版规则起点要求 `> 512` token，而 `4–128` 档 decode 宽度均低于 `512`（该规则在 `v0.34.0` 已移出本地管理器）；
- **乘系数接相加（`fuse_muls_add`）**：要求图中常数严格等于模型路由缩放常数，实际命中须查编译日志。

## 双机 CPU 绑核、性能剖析与 GLM5 教程同文件分叉

**1. 双机 `16` 个 Worker 的本机卡号绑核规则。** 两台 Atlas 800 A2 各自通过环境变量暴露本机 `0–7` 卡（全局通信 `rank` 为 `0–15`，但绑核一律认**本机设备号 `0–7`**，`node1` 同样从 `0` 起算）。每台机 `8` 个 Worker 依次按四步在 ARM 主机上分核：① 查本机硬件拓扑的亲和核；② 与容器 `cpuset` 求交集；③ 若交集全落在单一 **NUMA**（Non-Uniform Memory Access，非一致性内存访问）节点，则把编号下一节点的允许核补进来组成共享扩展池；④ 多张卡共用同一扩展池时按卡序平分（每卡至少需 `5` 核：前 `2` 个留给中断 IRQ、末 `2` 个归 **ACL**（昇腾底层运行时接口）与 release 线程、中间归主线程池），并按本卡切片最小核号所在节点执行 `migratepages` 迁页。若 `cpuset` 不足 `5` 核/卡，Worker 捕获异常打印警告继续启动，因此“服务起来了”不等于“已成功绑核”。

**2. 性能剖析中的跨组拖宽效应（场景 M）。** 沿用多请求场景 M：`DP0` 在 `12` 条 decode 请求（`48` 位）中混入一条 `6,000` token 的新请求（未超 `8,192` 分块预算故整块下发），本步有效宽度暴涨至 **`6,048`**，而 `DP1` 仅有 `7` 条 decode 请求（**`28`** 个有效 token）。由于 `EP16` 跨机 MoE 必须对齐执行模式与批次宽度，`DP0` 直接把仅有 `28` 个真实 token 的 `DP1` 一并压回 eager、拉宽至 `6,048` 并推过 `128` 的 MC2 通信门槛——因此在排查 `DP1` 停顿前，必须先查 `DP0` 的批次宽度而非先怀疑网络：

```wiki-diagram
file: inference-performance-walkthrough-fig-glm-dp-bars
```

**3. 从 Worker 找到运行器和模型层。** 历史双机镜像把主干写在 `models/glm5_next.py`。在 `v0.34.0` 上跟踪一次文本请求，先看 Worker 如何直接创建二代模型运行器（MRV2），再沿 `worker/v2/model_runner.py` 的 `execute_model` 找到 `models/glm5next/model.py`。解码层按层号分到 `kda.py` 或 `attention.py`。回到采样阶段，若有语法掩码且 logits 非空，运行器在设备上原地应用掩码。排查回放时还要看 `ACLGraphWrapper` 实际选择的图，不能从历史七档推断当前捕获尺寸。

如果慢在抢占后的第一步，先检查 KV 传输。MRV2 在更新请求状态之前调用 `handle_preemptions`，确保被抢占的块在复用或清零前完成存出。纯多模态编码实例另走 `MMEncoderModelRunner`，不会经过这条文本执行路径。

```wiki-diagram
file: ascend-vs-upstream
```

教程也要按模型名区分。`GLM5.md` 同时列出 GLM-5 和 GLM-5.1，开头已明确 GLM-5 停止维护。GLM-5.3-Flash 要查独立的 `GLM5.3-Flash.md`。该提交里的教程页首仍指向较早分支，部署时应核对实际镜像与提交。它的 A3 分离示例使用 `TP1/PCP16` 预填充和 BF16 递推状态，不能用来解释历史双机的五组块表。

## 双机 W8A8 逐层量化范围与 20.58 vs 20.81 GiB 配方对照

**1. `W8A8` 是 ModelSlim INT8 动/静组合，而非原生 FP8。** 双机 `2 × Atlas 800 A2`（`TP8 / DP2 / EP16`，钉住 `vllm-ascend@db701c1f`）加载的 `GLM-5.3-Flash-w8a8` 属于 ModelSlim 导出的 **INT8 权重量化 + 逐 token 动态 INT8 激活（`W8A8_DYNAMIC`）**，不是原生 8 位浮点（FP8）；在 Atlas A2 上不能因新代 Ascend 950 支持 FP8/MXFP8 就反推历史双机跑在 FP8 上（底层数值编码见[低精度格式](low-precision-formats.md)，通用 W8A8 选路见[量化总览](quantization.md)）。

**2. 42 层 MoE 专家权重与辅助缩放账（EP16 每卡 18 专家）。** `GLM-5.3-Flash` 主干 `45` 层含 `42` 层 MoE（每层 `288` 个路由专家，EP16 下每卡放 `18` 个本地专家，隐藏维 `4096`）。在 `W8A8_DYNAMIC` 下，每卡每层路由专家 INT8 主体占 **`432.0 MiB`**，42 层主干合计 **`17.72 GiB`**（MTP 层另含 `1` 层专家 `432.0 MiB`）；每层每卡 `w13`/`w2` 的 BF16 系数与偏移（`576.0 KiB`）加上加载期构造的 FP32 系数副本（`288.0 KiB`）共 **`864.0 KiB`**，仅占权重主体的约 **`0.2%`**。

**3. 逐层「代码写死不量化」与「两版描述快照（`20.58` vs `20.81 GiB`）」边界。** 哪些层压成 8 位由模型建层是否传入 `quant_config` 与权重包内 `quant_model_description.json` 共同裁决（完整整卡权重子账见[双机部署量化账](glm-5-3-flash-two-node.md#量化版本和视觉塔怎样补进这份账)）：

| 裁决来源 | 覆盖部件 | 快照差异与子账边界 |
| --- | --- | --- |
| 模型代码建层时不接 `quant_config`（历史镜像 `db701c1f` 的 `glm5_next.py`） | 34 层 KDA 的 9 个投影（Q/K/V、两组门控、`b` 与输出投影）；稀疏索引器 K 与打分投影；词表嵌入 `embed_tokens`；路由器 `GateLinear`（非 CUDA 固定 FP32）；多模态视觉塔 `visual` | 与描述文件无关，代码硬锁保持浮点（视觉塔分塔量化与精调见[多模态视觉编码与特征缓存](multimodal-encoder-cache.md#新多模态模型量化精度对齐与服务级性能取证)） |
| 建层接 `quant_config`，由描述文件逐层定精度 | 前 3 层稠密 MLP；路由与共享专家；主干 11 层 + MTP 1 层稀疏 MLA 的四组投影（Q 压缩、KV 压缩、Q 展开、输出）；索引器 Q 投影；输出头 `lm_head` | **`3121f187` 快照**将稀疏 MLA 四组投影也标为 `W8A8_DYNAMIC`，语言权重子账约 **`20.58 GiB / 卡`**；旧 **`9e55cbc8` 快照**将该四组投影留作 `FLOAT`，子账多约 `228 MiB` 至 **`20.81 GiB / 卡`**（两版均将稠密 MLP 与专家标 `W8A8_DYNAMIC`、KV 展开/索引器 Q/`lm_head` 标 `FLOAT`，且均未计视觉塔、MTP 旋转矩阵与量化辅助张量；代码把 Q/KV 压缩合为单模块，描述文件仍分列两组权重） |

需要强调：**`quant_model_description.json` 只记录每层最终采用的精度标签，无法反推出离线制包时是否用了 AWQ、GPTQ、平滑算法或哪批校准集**（离线方法与交付清单见[量化方法与校准](quantization-methods.md)）。

在 `v0.34.0` 中，KDA 初始化基类时暂时清空量化配置，随后恢复。构造 `o_proj` 时显式传回保存的配置，所以必须再查目标权重的量化描述。路由器的 `GateLinear` 在要求 FP32 计算且没有适用的专用核时才将权重设为 FP32。

## 双机批不变性边界与 34 层 KDA / mHC 覆盖缺口

官方双机在线配方默认关闭 `VLLM_BATCH_INVARIANT`（批不变确定性模式，原理与标准模型用法见[批不变性](batch-invariance.md)）。若试图在 `GLM-5.3-Flash` 双机部署上强行开启它以消除 `12` 条纯 decode（`48` token，经两 DP 组对齐补至图尺寸 `64`）与混入 `6,000` token prefill（`6,048` token，MoE 整体切回 AllGather）跨两个数量级的批形状差异，仍会撞上三处模型与启动缺口：
- **调度与整图前提冲突**：双机默认开启分块预填充（chunked prefill），须显式加 `--no-enable-chunked-prefill`（该配方本身默认未开自动前缀缓存 APC，但不可外推到其他混合模型）；同时 `FULL_DECODE_ONLY` 整图模式在历史指南中与批不变冲突，须核对分段捕获（`PIECEWISE`）与工作区查询支持。
- **34 层 KDA 与 11 层稀疏 MLA 不在标准替换名单内**：`45` 层主干中有 `34` 层走独立 Triton 递推核（`chunk_kda` / `fused_recurrent_kda_fwd`），`11` 层稀疏 MLA 走专用 DSA 后端，批不变模式的标准矩阵乘 / 融合注意力（FIA）替换钩子均未覆盖它们，官方已验证清单亦不包含 `GLM-5.3-Flash`。
- **mHC 绕过门禁与启动序风险**：`models/glm5_next.py` 中的四路残差前后处理（`npu_hc_pre_v2` / `npu_hc_post`）直接调用底层自编译扩展 `vllm_ascend_C`，不经过 `enable_custom_op()` 检查；当 `VLLM_BATCH_INVARIANT=1` 在首次求值前使该门禁缓存 `False` 并跳过 `vllm_ascend_C` 导入时，后续 `mHC` 直接调用存在未注册风险，须在目标 Worker 实测核验（尚缺该双机部署开启批不变的端到端数值误差、吞吐代价与首次前向实测记录）。

### 双机输出排障分离与常驻思考模板补丁

按 [输出异常排查](inference-correctness-troubleshooting.md) 在双机 `GLM-5.3-Flash`（`TP8 / DP2 / EP16`、`W8A8`、`3` 步 MTP）上锁定首次分歧时，还须特别注意两条模型专属边界：
- **并行拓扑与 `W8A8` 量化分治**：两台机器共同持有 `EP16` 专家，缩成单机或调整 `TP/EP` 会改变权重分片与跨机归约拓扑，切换 `W8A8` 与浮点则改变数值表示精度，两项变量严禁在同一次对照中同时改动；开启 `3` 步 MTP 时按引擎最终接受的 token ID 序列（而非设备步数）对齐首次分歧。
- **常驻思考模板**：`v0.34.0` 由上游 `vllm/parser/glm47_moe.py` 识别 GLM-5.3 模板。它检查 `[gMASK]<sop>`、`Reasoning Effort:`、`<tool_call>`、`<arg_key>`、`<arg_value>`，并确认模板不含 `enable_thinking`。这类模板总会开启思考。调用方即使传入 `thinking=False` 或 `enable_thinking=False`，解析器也会告警一次并忽略关闭请求，避免思考内容漏进 `content`。

### 双机 GLM 接入 RL 的四道异构关卡

历史双机 `GLM-5.3-Flash`（`db701c1f`、`TP8 / DP2 / EP16`、`W8A8`）是在线推理配方，未配置训练端与权重传输引擎。若尝试把它接入在线强化学习（通用机制与 `rl_config` 见 [vLLM-Ascend for RL](vllm-ascend-for-rl.md)），除通用暂停与换权重流程外，还须跨过四道异构关卡：
- **旧版权重更新接口与 16 Worker 协同**：历史绑定镜像 `db701c1f` 仅含早期权重更新接口（启动前检查旧环境变量 `VLLM_ASCEND_ENABLE_NZ`，无现役版本的统一 `RlConfig`），而 `v0.34.0` 的稀疏更新 `sparse_hccl` 又要求未量化普通稠密排布（`ND`）权重，不适用 `W8A8`；且每轮更新边界必须协调双机全部 **16 个 Worker** 同步暂停并完成切换。
- **`FA3` 训推一致拒检稀疏 MLA（`SFA`）**：在 `v0.34.0` 中，未开启预填充上下文并行（`PCP == 1`）且同时启用 `rl_config.enabled` 与 `enable_training_consistency=true` 时，启动校验会进入 `FA3` 分支并对稀疏 MLA（`SFA`）直接报错拒绝；即便开启 PCP 绕过该启动校验，也不代表该混合模型具备训推注意力一致能力。
- **混合注意力批不变覆盖缺口**：`34` 层 KDA 线性注意力与 `mHC` 自定义算子的批不变覆盖缺口如上节所述，未覆盖在官方已验证清单内。
- **`W8A8` 量化元数据与分片同步未验证**：跨卡更新 `W8A8` 模型时，除主权重外，`scale / offset` 量化元数据、`TP8 / EP16` 分片映射及与训练框架的端到端同步均缺少实测验收，不能认定该组合开箱可用。

### 双机专家并行与睡眠模式边界

双机 `GLM-5.3-Flash`（`vllm@0fc695fc` + `vllm-ascend@db701c1f`，`TP8 / DP2 / EP16`、`W8A8`）官方在线配方默认**未开启** `--enable-sleep-mode`（详见[双机部署前提](glm-5-3-flash-two-node.md#部署前提)），启动走常规分配路径且仅在显式调用管理接口时才进入休眠。若计划将这套双机部署改造成训推同卡轮训并启用[睡眠模式（Sleep Mode）](sleep-mode.md)，须同步跨过三条配置与拓扑边界：
- **先剥离官方脚本里的 `expandable_segments:True` 并对齐 `NZ` 守卫**：双机官方启动脚本显式导出了 `PYTORCH_NPU_ALLOC_CONF=expandable_segments:True`，与睡眠专用内存池（`CaMemAllocator`）互斥，不剔除会在建池时直接断言失败；同时须将 `weight_nz_mode` 设为 `0`（历史镜像 `db701c1f` 的 `wake_up()` 同样在非零 `weight_nz_mode` 时抛 `ValueError`，旧版 `start_weight_update()` 则检查 `VLLM_ASCEND_ENABLE_NZ=0`），并在休眠与重载窗口挡住外部流量。
- **跨机 `EP16` 必须全组同步休眠与唤醒**：双机 `288` 个路由专家跨 `16` 张卡切分，单台机器并不构成完整模型副本，休眠、重载与唤醒必须协调全部 `DP` 与 `EP` 执行组同步推进（控制层具备跨 DP 组的暂停共识与恢复同步）。
- **历史控制层行为与实测缺口**：历史绑定镜像 `vllm@0fc695fc` 的 `EngineCore.wake_up()` 在单标签唤醒（例如只唤醒权重）后就会恢复调度，调用方必须全程挡流直至全部标签恢复与权重重载完成（`v0.34.0` 的上游在全部标签恢复后才恢复调度）；此外，该混合注意力（`34` 层 KDA + `11` 层稀疏 MLA）叠加 `W8A8` 的双机配置目前尚无睡眠显存释放量、唤醒时延与输出一致性的真机实测（常规显存预算仍以[双机部署 KV 预算](glm-5-3-flash-two-node.md#剩下的显存变成多少-kv-cache)为准）。

### 双机冷启动不走 Netloader 与 EP16/MTP 扩容边界

双机 `16` 卡 `GLM-5.3-Flash`（`DP2 + TP8 + EP16`、`W8A8`、`3` 步 MTP，历史镜像 `db701c1f`）官方在线配方采用 `safetensors` 文件预取配合默认 `load_format="auto"` 读盘启动，**并未启用 `--load-format netloader`**（通用卡间权重直传原理见 [NetLoader 指南](netloader-guide.md)）。若要在扩容第二套同构双机实例时引入 NetLoader，须核对三条模型与镜像专属边界：
- **同一套双机的两台机器不能互当供方**：虽然两台机器对应卡上的稠密层 `TP8` 分片一致，但 `EP16` 把 `288` 个专家拆成 `16` 份互不相同的专家分片，两机全局 `rank`（`0–7` 与 `8–15`）不同且首次冷启动时尚无热权重；扩容时必须已有一整套 `16` 卡同构热实例，让新实例 `rank k` 一对一指向旧实例 `rank k`。
- **历史镜像 `db701c1f` 属于旧版原始参数协议**：该固定镜像的 `netloader` 代码不含 `v0.34.0` 的后处理推理布局直传与张量清单校验，且官方已测模型清单（`DeepSeek-V3.1` / `DeepSeek-V4` / `GLM-5.1`）尚未包含 `GLM-5.3-Flash`，不可拿 `GLM-5.1` 结果替代实机贪心一致性、逐阶段加载耗时与显存峰值核验。
- **端口上界与通信缓冲实配值**：开启 `MTP` 草稿通道后 `16` 卡（最大 `rank = 15`）显式基础端口须满足 `LISTEN_PORT <= 55520`（草稿通道加 `10000`）；此外该双机配方实配 `HCCL_BUFFSIZE=1024`（单位 MB），不可把默认 `200 MB` 当成该教程的实际通信缓冲占用。

### 双机 EP16 与量化下的 LoRA 边界

双机 `16` 卡 `GLM-5.3-Flash`（`vllm@0fc695fc` + `vllm-ascend@db701c1f`，`TP8 / DP2 / EP16`、`W8A8`）官方在线启动命令未传入 `--enable-lora`（见[双机部署前提](glm-5-3-flash-two-node.md#部署前提)），[单请求主线](one-request.md)也仅走冻结基座通路。若在这套双机配置上评估挂接低秩适配器（通用机制与 `Qwen3` 标尺账见 [LoRA 低秩适配](lora.md)），须把历史文档口径、`ALLTOALL` 通信改道与实测缺口分开核对：
- **历史文档支持口径与代码分叉**：历史绑定镜像 `db701c1f` 的昇腾 LoRA 文档明文标注 MoE 挂 LoRA 不支持专家并行（EP）与量化，而本双机配方同时占满 `EP16` 与 `W8A8`。
- **`v0.34.0` 放开通用矩阵但会改道小批 `MC2`**：通用支持矩阵虽已放开非量化及 `W8A8_DYNAMIC` 搭配 `AllGather / All-to-All`，但只要同时开启 `LoRA` 与 `EP > 1`，引擎就会在硬件挑路前将 MoE 通信强制切换为 `ALLTOALL`（融合 `MC2` 核内部无法插入低秩旁路），原本双机 `EP16` 小批 decode 依赖的 `MC2` 快路径会随之绕开。
- **参数比例不等于整机验收**：按隐藏维 `4096` 计，单个 `4096 × 4096` 线性层在秩 `r = 16` 下的静态低秩参数仅占单层基座的 `0.78125%`（参照 `3121f187` 量化快照每卡语言权重子账约 `20.58 GiB`，静态槽位按 `--max-loras × --max-lora-rank` 另行预扣）；但通用矩阵支持不代表 `GLM-5.3-Flash` 异构主干已完成精度与性能验收，目前仍缺官方对该模型的 LoRA 支持声明，以及切走 `ALLTOALL` 后的实机时延、吞吐与显存实测记录。

### 双机 16 卡 RFork 同构扩容推演与两本账

官方双机 `16` 卡 `GLM-5.3-Flash` 配方（`TP8 / DP2 / EP16`、`W8A8`、`3` 步 MTP，见[双机部署前提](glm-5-3-flash-two-node.md#部署前提)）原命令未开 RFork，走默认磁盘加载（[Worker 生命周期](npu-worker-lifecycle.md)里的约 `305 GiB` 是所列语言权重的遍历估算，非实测磁盘读量）；历史旧官方指南表仅列 `GLM5-W4A8`，不含 `GLM-5.3-Flash` W8A8。按 `3121f187` 量化快照与社区上游 `main` 的 [RFork 机制](rfork.md)联合推演，若对已有热实例 A 再扩一套完全同构的 `16` 卡实例 B，须认清四条边界：

- **16 张卡各借同号卡，主草双会话共 32 张租约**：B 的第 $r$ 号卡只能借 A 的第 $r$ 号卡，因为配对键 `seed_key` 同时锁定 TP 组内编号（$r \bmod 8$）与 EP 组内编号（跨 `16` 卡即 $r$）；MTP 草稿层（`Glm5NextMTP` 暂未纳入自动 checkpoint 归属恢复，代码以 `has_own_lm_head` 区分构造期自建词表与真实权重）额外带 `is_draft_model` 身份，因此 `16` 卡主模型会话与 `16` 卡草稿会话均走到借用并获租时，合计向协调器申请 **`32` 次、拿 `32` 张租约**。
- **读取子账与常驻子账是两本账**：`3121f187` 快照所列主要语言权重默认常驻子账约 `21,078 MiB`（`20.58 GiB`），但不含表外视觉塔、MTP `32 MiB` 旋转矩阵与其余量化辅助项（旧 `9e55cbc8` 快照 MLA 四组投影仍为浮点，差额见[量化版本与视觉塔](glm-5-3-flash-two-node.md#量化版本和视觉塔怎样补进这份账)）。RFork 在加载期登记与直读，除常驻项外还要额外计入两笔：每层路由专家 W8A8 缩放、偏移与 FP32 副本（每卡每层 `864 KiB`），以及草稿模型加载完成前尚未重绑主模型时自建的两份 TP8 词表张量（每份 `19,360 × 4,096 × 2 B = 151.25 MiB`）：

| 项目（`3121f187` 所列语言子账） | 组成算式 | 估算值 | 说明 |
| --- | --- | --- | --- |
| 主模型读取子账 | $20{,}537\text{ MiB} + 42 \times 864\text{ KiB}$ | $\approx 20{,}572\text{ MiB}$ | 至少 $\lceil 20{,}572 \div 1{,}024 \rceil = 21$ 批（最大单张量路由专家 `288 MiB < 1 GiB`） |
| MTP 草稿读取子账 | $540.75\text{ MiB} + 864\text{ KiB} + 2 \times 151.25\text{ MiB}$ | $\approx 844\text{ MiB}$ | 含加载期自建两份 TP8 词表；未计表外项，不能单凭此数断言只读 1 批 |
| 每卡读取子账 | $20{,}572 + 844\text{ MiB}$ | $\approx 21{,}416\text{ MiB} \approx 20.91\text{ GiB}$ | 较默认常驻子账约 `20.58 GiB` 多计约 `339 MiB`；整实例同范围约 `335 GiB` |

- **W8A8 省不掉后处理，且两道 MoE 临时钩子均不命中**：A 的 `int8` 专家权重已转置并转为昇腾 NZ 排布、FP32 缩放副本挂在 MoE 层普通公开属性上（须靠「先转布局再搬」路径的公开属性扫描进清单），因此 `model_config.quantization` 非空会命中「先转布局再搬」路径，B 必须对空参数跑一遍 `process_weights_after_loading` 并调用 `torch.npu.synchronize()` 等待异步转换落盘后才能直读。未开 `multistream_overlap_shared_expert` 且已走 W8A8 处理后布局时，读前共享专家包装还原与读后跳过未量化 MoE 转置两道临时钩子均不命中。
- **稀疏索引器 `topk_indices_buffer`（每卡 `132.09` / `136.0 MiB`）被运行期名单拦下**：按 `max_num_batched_tokens = 8,192` 计，主干 11 层共用一份索引器下标工作区，MTP 草稿另建一份——历史固定镜像 `db701c1f` 主干宽 `2,048 + 4 - 1 = 2,051` 占 `67,207,168 B ≈ 64.09 MiB`、MTP 草稿按 128 列对齐为 `2,176` 占 `68.0 MiB`（合计 `132.09 MiB`）；上游主线（`d9945916`）主干与草稿均按 128 列对齐为 `2,176`（`8,192 × 2,176 × 4 B = 68.0 MiB` 各一份，合计 `136.0 MiB`）。该缓冲挂在 MLA 索引器公开属性上，由 `_RUNTIME_ONLY_TENSOR_NAMES` 按属性名拦截排除，避免跨批上限部署错配或重复传输。
- **冷启动无源必回退，且默认 `INFO` 日志仅见 `4` 行**：`DP2` 只是单实例内部两组而非两个独立实例，首次冷启动无同身份源实例时 32 个会话均会收到 404 并回退重做一遍搭模型与后处理（MTP 草稿因自带独有层且加载期尚未重绑主模型词表，不会在第 5 步走 `shared_target` 提前复用）；若开启 `enable_sleep_mode`、`weight_transfer_config` 或 `parallel_config.enable_eplb`，加载器直接告警并改走默认加载。由于 `TP8` 下只有 `rank 0` 与 `rank 8` 满足 `tp_rank == 0`（每机 1 卡），全部未命中时默认 `INFO` 级别总共只打 **`4` 行未命中提示与 `4` 行加载汇总**（每机主、草稿各 1 行），其余 `28` 个会话都在 `DEBUG` 级别，逐卡核查必须开启 `VLLM_LOGGING_LEVEL=DEBUG`。
- **登记保活可能少掉约 `38` 个 KV 块（条件推演，未实测）**：若草稿在登记时仍持有独立底层存储、加载后才重绑主模型同名权重、且旧登记随会话一直保活，则 `storage_holders` 会把两份自建词表（合计约 `302.5 MiB`）钉在显存里释放不掉；其余预算不变时折合 `302.5 MiB ÷ 8,355,840 B ≈ 38` 块（以假设权重 `21 GiB` 的 `3,855` 块教学起点推演约为 `3,817` 块，真实起点以实机加载与 profile 日志为准）。

## 生产边界与防坑速查表

排障 `vllm-ascend` 冷启动接线、显存三扣减、自编译算子、7 档图回放与新版 `MRV2` 迁移时，按以下速查表逐项核验（混合注意力数学与访存原点见[分册一](glm-5-3-flash-attention-and-dsa.md)）：

| 场景与动作 | GLM-5.3-Flash 实际表现与代码门禁 | 推荐处理策略 |
| --- | --- | --- |
| 启动不传 `--max-num-batched-tokens` | 未显式配置时自动兜底预算会跌回 `2,048`（而非官方配方的 `8,192`），长提示词被拆成更多步 | 按双机配方显式传入 `8,192` 与 `max_num_seqs=32`，并确认 `640` 块长豁免已生效 |
| `u = 0.85` 之外表外余量估算不足 | `15%`（`9.60 GiB`）须兜底 `54 MiB` 索引器 FP32 副本与 `7` 档 decode 整图显存，拉太满会在录图期 **OOM**（显存溢出） | 保持 `u = 0.85` 或在日志核实 `npugraph_memory_bytes` 后再谨慎上调 |
| 镜像未编译或漏装自编译 KDA 算子 | 34 层 KDA prefill 硬依赖 `kda_gate_cumsum` 与 `chunk_kda_fwd`，缺失直接抛 `RuntimeError` 无 PyTorch 回退 | 启动前校验 `vllm_ascend_C` 扩展注册与 `libcust_opapi.so` 库路径 |
| 误以为开 `FULL_DECODE_ONLY` 即跳过全部 eager | 主干 45 层只要任一 DP 组混入 prefill 或步宽超 `128`，才会触发跨 DP 模式降级退回 eager；纯 decode 步（`<= 128`）中主干仍按 4-token 档位回放 FULL 整图，仅随后的 MTP 3 遍草拟独立走 eager，不会把主干拖出 FULL 图 | 用 `Running batch with cudagraph_mode` 调试日志与 profiler 分别核实主干回放率与 MTP 草拟耗时 |
| 用历史单文件路径排查现役部署 | `v0.34.0` 的 Worker 直接创建 MRV2 | 从 `worker/v2/model_runner.py` 追到 `models/glm5next/`，按层确认后端 |
| 把 `GLM5.md` 当成 `GLM-5` 仍在护的依据 | `GLM5.md` 第 11 行声明 `GLM-5` 已停止维护，仅 `GLM-5.1` 在护；`GLM5.3-Flash.md` 另有专属版本基线 | 查教程必先核对文档首屏维护声明、镜像标签与 实际并行参数 |
| 误在双机 Atlas A2 GLM 上套用 A3 `tools/ai_qos` | 双机 GLM 运行在 Atlas A2（机内 HCCS + 跨机 RoCE），不在 A3 UB 交换机 [AI QoS](ai-qos.md) 支持范围内，教程脚本与 `db701c1f` 均未调用该工具（特权容器与 AIV 通信环境变量另有用途） | A2 跨机网络优先级改由 HCCL 运行期参数（如 `HCCL_RDMA_TC/SL`）配置，切勿套用 A3 UB Switch 命令 |

## 对照源码

- 官方历史双机 GLM-5.3-Flash 教程给出 `TP8 / DP2 / EP16`、`W8A8`、`FULL_DECODE_ONLY` 7 档宽度、MTP 草稿 `enforce_eager: true` 与 `u = 0.85` 基准配置 [S1]。
- 平台接线（`640` 块长豁免、`DP+PCP` 拒检、编译后端设置）与双层运行时补丁装载分别位于 `platform.py`、`patch/platform/__init__.py` 与 `patch/worker/__init__.py` [C2][C4]。上游模板识别与忽略关闭思考请求的两个分支见来源 20–21。
- 历史镜像的显存双试跑扣减、`ExecuteModelState` 交接、五组块表与接受数同步见 [C5][C6]。`v0.34.0` 的 Worker 与 MRV2 执行入口见 [C12][C13]，原地掩码和图回放见来源 22–23。设备查询和后端映射见来源 26–27，教程维护声明和运行示例见来源 28–29，LoRA 选路、主线索引工作区及唤醒条件见来源 30–33。
- 逐层算子注册、`ACLGraphWrapper` 同步与回放、`npugraph_ex` 编译接口与 ARM 亲和绑核分别见 `register_custom_ops.py`、`acl_graph.py`、`compiler_interface.py` 与 `cpu_binding.py` [C7][C8]；历史单文件 `models/glm5_next.py` [C11] 在 `v0.34.0` 中对应 `models/glm5next/model.py` 模块包 [C14]，其各投影 `quant_config` 传参与路由器 `GateLinear` FP32 约束见来源 17–19、24–25，两版历史 W8A8 描述快照（`9e55cbc8` vs `3121f187`，对应 `20.81` vs `20.58 GiB` 语言权重子账）见 ModelScope 固定文件 [S15][S16]。
- **推导与待核边界**：`19` 进程 Patch 装载账、`30.00 GiB / 3,855` 块显存三扣减、`15%`（`9.60 GiB`）表外余量、R1 `1.24 MiB` 执行状态三张量逻辑体积与 `DP0 6,048` 拖宽 `DP1 28` 均由源码与配置静态推算 [D]；`R1` 与场景 `M` 为教学设定 [A]。待核：双机 A2 实机录 `7` 档整图的真实 `npugraph_memory_bytes`、`npugraph_ex` 外部后端实际改图命中与主机真实 NUMA 核号分布尚缺现场启动日志与 profiler trace [I]。
