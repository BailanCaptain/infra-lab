---
id: core-cli-params
title: 昇腾 vllm serve 调参全景指南：五步参数决策地图、显存实测明细与源码排雷
type: concept
origin: direct
legacyAnchors:
  五个核心旋钮到底在拉扯哪两张账单: 单卡显存构成核算dense-与-moe-真机实测对照
  算透一张昇腾卡的显存账dense-与-moe-真机实测对照: 单卡显存构成核算dense-与-moe-真机实测对照
  为什么昇腾在线服务默认批预算是-2048拆解-6-分支求值与-sppcp-静默取整: 一步前向怎样分蛋糕单步批预算与默认-2048-破案
  默认批预算怎样从-2048-或-256-起步拆解-6-分支求值与-sppcp-静默取整: 一步前向怎样分蛋糕单步批预算与默认-2048-破案
  1-参数解析早退notimplementederror-如何把-device_memory-置零: 1-参数解析早退三档硬件表与-device_memory-归零
  2-未手传参数时的-6-条顺序分支: 2-6-条顺序分支与-max_num_seqs-的独立缺省求值
  跨子系统联动哪些组合会悄悄失效哪些会直接报错: 按危害等级排雷静默失效运行期炸雷与启动硬拦截
  静默改写: 1-第一档最危险不报错的静默失效与后写覆盖
  静默改写规则: 1-第一档最危险不报错的静默失效与后写覆盖
  常见误解: 线上调参异常与配置边界核对
  生产边界与防坑速查表: 线上调参异常与配置边界核对
summary: >-
  按真实上线顺序建立昇腾 vllm serve 完整参数决策地图：从量化与 TP/EP/PP 并行、910B3 60.96 GiB 稠密与 MoE 显存实测明细、图编译融合、批预算 6 分支求值，到静默失效与 P/D 联检排雷。
aliases:
  - vllm serve 核心参数
  - 核心参数调优
  - CLI 参数调优
  - 启动参数调优
  - 批预算全分支
  - '--max-num-batched-tokens'
  - '--max-num-seqs'
  - '--max-model-len'
  - '--performance-mode'
  - performance_mode
  - 参数静默改写
  - 参数互斥联检
  - P/D 联检工作台
chapters:
  - '08'
order: 1
sources:
  - 'vllm@62d4bc3c:vllm/config/cache.py#L186-L227'
  - 'vllm@62d4bc3c:vllm/config/cache.py#L386-L393'
  - 'vllm@62d4bc3c:vllm/config/model.py#L2683-L2728'
  - 'vllm@62d4bc3c:vllm/config/scheduler.py#L40-L116'
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L136-L187'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L336-L346'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L2977-L3076'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L3188-L3274'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L735-L864'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L397-L411'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1706-L1794'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2448-L2487'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L130-L170'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L829-L908'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1153-L1177'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L744-L843'
  - 'vllm-ascend@4fdaeb39:docs/source/faqs.md#L167-L171'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/pipeline_parallel.md#L170-L247'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/pipeline_parallel.md#L420-L423'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/flash_attention.md#L40-L145'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1365-L1484'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/kv_cache/hif8_c8.py#L12-L26'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1543-L1554'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1146-L1151'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L1387-L1393'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L220-L234'
  - 'vllm-ascend@d9945916:vllm_ascend/platform.py#L629-L660'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L1096-L1103'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L87-L96'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1073-L1077'
  - 'vllm@62d4bc3c:vllm/config/cache.py#L495-L501'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L24-L79'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L421-L572'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L676-L695'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L537-L542'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/kv_cache_dtype_handlers.py#L77-L87'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: ascend-model-onboarding
    kind: builds-on
    note: 先核对五维环境配套与模型目录静态开销，再按本页五步决策顺序定启动参数
  - to: chunked-prefill
    kind: builds-on
    note: 理解单步先扣 Decode 再分给 Prefill 的预算博弈，才能看清批预算参数对首字与吐字的影响
  - to: kv-cache-memory-profiling
    kind: builds-on
    note: 显存水位比例与启动七级扣减细节在那页展开，本页把全部影响单卡显存的参数家族放进同一份清单
  - to: ascend-config-system
    kind: builds-on
    note: 理解 additional_config 的解析入口与校验时机，才能追踪跨子系统静默改写
  - to: npugraph-ex
    kind: builds-on
    note: 图模式与 static_kernel、super_kernel 的三级依赖状态机与录图开销细节见该页
  - to: pd-disaggregation
    kind: builds-on
    note: P/D 分离两侧不对称并行目标与 Mooncake 传输约束是双实例联检的架构前提
contradicts: []
updated: '2026-12-29'
---

很多人在昇腾上第一次调 `vllm serve`，都有过这种挫败感：加卡做张量并行，吐字反而变慢；把显存水位调到 `0.95`，服务没接一条请求就先爆了显存；明明写上了图融合开关，压测吞吐却纹丝不动。

问题往往不在某一个参数填错了，而在于**调参的顺序反了**。一张昇腾卡的显存、带宽和每一步计算额度紧紧咬在一起：权重怎么切、KV 缓存留多大、算子怎么录图、每步塞多少请求、跨实例怎么接力，每一步都卡着下一步的脖子。

参数规则以 `vLLM Ascend v0.34.0` 为准。稠密模型 `Qwen3-8B` 与混合专家模型（MoE）`Qwen3-30B-A3B` 的数字来自 [910B3 历史实测](../sources/ascend-910b3-measured-baseline.md)，用于说明预算怎么算。上线前请用目标镜像复测。

## 第一步到第五步：昇腾 `vllm serve` 完整参数决策地图

面对空白命令行，最省时间的办法是从外往里依次定好五件事——**先让模型稳稳装进显存，再切出够用的缓存池和录图余量，接着把芯片跑快，最后再抠并发排班与跨机扩展**。前一步没定稳，后一步调出来往往全是假象。

| 决策顺序 | 这一步解决什么问题 | 核心参数家族 | 动的是哪块资源 / 深入专页 |
|---|---|---|---|
| **第 1 步 · 装得下** | 权重压多小、拆到几张卡？ | `--quantization`、`--dtype`、`--tensor-parallel-size`（TP）、`--data-parallel-size`（DP）+ `--enable-expert-parallel`（EP）、`--pipeline-parallel-size`（PP）、`--enable-eplb` 与 `--eplb-config` | 直接改变单卡常驻**权重显存**；见[量化](quantization.md)、[TP](tensor-parallel.md)、[EP](expert-parallel.md)、[PP](pipeline-parallel.md)、[EPLB](eplb.md) |
| **第 2 步 · 切显存** | 剩下显存怎么分给 KV、通信和录图？ | `--gpu-memory-utilization`、`--kv-cache-memory-bytes`、`--max-model-len`、`--kv-cache-dtype`、`--block-size`、`--prefill-context-parallel-size`（PCP）、`--decode-context-parallel-size`（DCP）、`HCCL_BUFFSIZE*`、`PYTORCH_NPU_ALLOC_CONF` | 决定单卡能切出多少 **KV cache** 块与安全余量；见[显存预算](kv-cache-memory-profiling.md)、[KV 量化](kv-cache-quantization.md)、[Context Parallel](context-parallel.md) |
| **第 3 步 · 跑得快** | 算子怎么打包下发、历史能不能复用？ | `--enforce-eager`、`--compilation-config`（`cudagraph_mode` / 捕获档位）、`--additional-config`（`ascend_compilation_config` 三级融合）、`--async-scheduling`、`--enable-prefix-caching` | 决定下发开销、预算外**录图显存**与前缀跳过；见[ACL Graph](acl-graph.md)、[npugraph_ex](npugraph-ex.md)、[异步调度](async-scheduling.md)、[Prefix Caching](prefix-caching.md) |
| **第 4 步 · 稳并发** | 每一步塞多少条对话、多少词进前向？ | `--max-num-seqs`、`--max-num-batched-tokens`、`--performance-mode`、`--enable-chunked-prefill` / `--no-enable-chunked-prefill` | 决定试跑**激活峰值**，以及首字 **TTFT** 与吐字 **ITL** 的平衡；见[Chunked Prefill](chunked-prefill.md) |
| **第 5 步 · 拆池定制** | 要做 P/D 分离或专用调度策略吗？ | `--kv-transfer-config`（Mooncake）、`--additional-config`（`scheduler_config`） | 涉及跨实例拓扑配比与调度器优先级；见[PD 分离](pd-disaggregation.md)、[Mooncake](mooncake-connector.md)、[配置体系](ascend-config-system.md) |

摸清这张总地图后，真正决定上线顺不顺手的，是后面三件最容易算糊涂的事：**单卡显存到底怎么分、单步批预算为什么默认退回 `2048`、以及哪些参数组合会悄悄失效或当场拦停**。

## 单卡显存构成核算：Dense 与 MoE 真机实测对照

**动手调任何显存参数前，先记住一个和 NVIDIA 不同的基数：昇腾 `910B3` 板卡标称 `64 GiB`，但启动时 `acl.rt.get_mem_info` 返回给进程的可用总量是 `60.96 GiB`。**

如果不手传固定字节数 `--kv-cache-memory-bytes`（注意启动日志里的建议文案仍印成 `--kv-cache-memory=...`），`NPUWorker` 会拿这个进程可见总量 $M_{\text{total}}$ 乘以水位比例 `--gpu-memory-utilization`（$u$，字段默认 `None`，`resolved_gpu_memory_utilization` 在常规模式取 **`0.92`**，可扩展 KV 池取 `1.0`，部分旧 FAQ 残留的 `0.9` 文案已过时），划出本实例允许使用的预算线 `requested_memory`。随后，引擎用假输入跑一遍摸底前向 `profile_run()`，从预算里扣掉常驻权重、试跑激活峰值以及非 PyTorch 底噪，剩下的才一次性切成基础 KV 池：

$$M_{\text{KV,base}} = M_{\text{total}} \times u - \bigl(M_{\text{weights}} + M_{\text{act}}(B_{\text{tokens}}) + M_{\text{non-torch}}\bigr)$$

如果还开了多 KV 组、层复用、卸载或 KVPP（KV 池流水并行），框架会在这份基础池上继续裁剪（七级明细见 [KV cache 显存预算](kv-cache-memory-profiling.md)）。把稠密模型 `Qwen3-8B` 和 MoE 模型 `Qwen3-30B-A3B` 在 `910B3` 上的 BF16 真机显存明细并排摆开，五块显存各自归谁管，一眼就能看透：

```wiki-diagram
file: core-cli-four-knobs
```

下面这份 **BF16 精度**真机实测核对表采自 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)（其中 `Qwen3-8B` 设 `u=0.85`、`max_model_len=32768`，`Qwen3-30B-A3B` 设 `u=0.88`；表内 `15.29 / 14.27 / 7.52 GiB` 均为 BF16 权重实测，若如后文配方 B 改用 W8A8 量化权重，单卡权重占用会进一步约减半；单卡与八卡 `Qwen3-8B` 的输入长度不同，跨组对照请盯稳态 `TPOT`）：

| 模型与并行拓扑（910B3 · BF16 真机） | 单卡权重（BF16） | `non_torch` | 单卡可用 KV | 总 KV 容量（tokens） | 预算外录图占用 | 单请求 `TPOT` | `c=16` 总吞吐 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `Qwen3-8B` · `TP=1`（单卡） | `15.29 GiB` | `0.03 GiB` | `36.29 GiB` | `264,192` | `2.59 GiB` | **`78.54 ms`** | **`195.28 tok/s`** |
| `Qwen3-8B` · `TP=2`（2 卡） | `7.66 GiB` | `0.43 GiB` | `43.52 GiB` | `633,728` | `2.93 GiB` | `87.12 ms` | `171.13 tok/s` |
| `Qwen3-8B` · `TP=4`（4 卡） | `3.84 GiB` | `0.43~0.44 GiB` | `47.35 GiB` | `1,379,200` | `3.10 GiB` | `90.57 ms` | `167.30 tok/s` |
| `Qwen3-8B` · `TP=8`（8 卡） | `1.94 GiB` | `0.44 GiB` | `49.27 GiB` | `2,869,888` | `3.21 GiB` | `94.42 ms` | `160.38 tok/s` |
| `Qwen3-30B-A3B` · `TP=4+EP=4` | `14.27 GiB` | `0.45 GiB` | `38.73 GiB` | `1,692,032` | `2.30 GiB` | **`77.90 ms`** | **`179.70 tok/s`** |
| `Qwen3-30B-A3B` · `DP=2+TP=4+EP=8` | **`7.52 GiB`** | `0.55 GiB` | **`45.21 GiB`** | **`3,950,336`**（双 DP） | `2.64 GiB` | `96.36 ms` | `149.45 tok/s` |

盯着这张表看一分钟，四条实战结论会自己跳出来：

**第一，压缩和拆权重，稠密看量化与 TP，MoE 关键看 EP。** 同样是 `Qwen3-30B-A3B`，4 卡 `TP=4+EP=4` 每张卡要扛 `14.27 GiB` 权重；扩到 8 卡 `DP=2+TP=4+EP=8` 后，路由专家均摊到 8 张卡上，单卡权重直接腰斩到 `7.52 GiB`，单卡可用 KV 池立刻多出 `6.48 GiB`。反过来，如果你在 Atlas A3 或昇腾 950 上开了带非零 `num_redundant_experts` 的 EPLB，每卡多出来的冗余专家副本会反向吃掉权重显存（Atlas A2 不支持冗余专家，必须保持为 `0`）。

**第二，加 TP 首先换来的是容量，不保证单请求更快。** 网上很多教程习惯把“加 TP”和“降延迟”画等号，但这组 `910B3` 实测给出了相反的结果：`Qwen3-8B` 从单卡扩到八卡，总 KV 容量涨了十倍（单卡可用 KV 池也从 `36.29 GiB` 涨到 `49.27 GiB`），单请求吐字间隔 `TPOT` 却从 `78.54 ms` 一路拖慢到 `94.42 ms`。原因很实在——每一层前向多出两次跨卡 `All-Reduce` 同步，叠加一项候选因素：历史镜像中的非连续 KV 视图在 Eager 解码实测中会触发整池复制，若线上 `FULL` 图同样重放该复制（尚待线上设备时间线实测），每卡缓存池变大还会加重这项开销。所以记住一条朴素原则：**单卡装得下且 KV 够用时，优先用多副本（独立实例或 DP）扩吞吐；装不下或真需要海量 KV 时再加 TP 与 EP。**

**第三，KV 池吃紧时，先压单条占用，别急着猛拉 `u`。** 最立竿见影的办法是按业务截短 `--max-model-len`。这个参数默认取模型 `config.json` 上限（比如 `40960`），传 `-1` 则按剩余显存自动收敛；启动校验会先预留 `1` 个永久空块，确认至少装得下 `1` 条满长序列，如果超过模型训练上限且没设 `VLLM_ALLOW_LONG_MAX_MODEL_LEN=1` 会直接抛 `ValueError`。如果业务确实需要长上下文，还可以叠加 `--kv-cache-dtype`（用 C8［INT8 8 位整数 KV 缓存量化］或 `mxfp8` 压低每词字节数）或者跨卡上下文并行 `PCP / DCP`，都比把水位拉到极限安全得多。

**`--kv-cache-dtype hif8` 只适用于满足条件的稀疏 MLA 路径。** 需要昇腾 950PR/950DT 和 ModelSlim `QK_HIF8_PER_TENSOR` 配方，PCP 与 DCP 都须为 1，也不能同时开稀疏 KV 卸载。不要直接套到上面的 Qwen3 例子。显式指定 KV 字节数仍要执行 `profile_run`，还可能按多组缓存布局缩放。

**第四，昇腾先切 KV 池，再录图。** 切完 KV 池后，名义预算外空间是 $(1-u) \times M_{\text{total}}$，但真机上启动前已有约 `0.37~0.39 GiB` 初始上下文占用，因此**真正留给录图的空闲余量是 $F - u \times M_{\text{total}}$**（$F$ 为启动初始空闲显存，详见[推理排障总纲](inference-troubleshooting.md)）。按下图 `910B3` 进程可见总量 $T = 60.96\text{ GiB}$、启动空闲 $F \approx 60.57\text{–}60.59\text{ GiB}$ 核算：默认 `u = 0.92` 对应名义余量 `4.88 GiB`（实际初始空闲余量仅 **`4.49 GiB`**）；改成 `0.90` 后，实例预算为 `54.86 GiB`，名义余量 `6.10 GiB`（实际空闲余量 **`5.71 GiB`**）；若拉到 `0.96`，名义余量仅剩 `2.44 GiB`（实际约 `2.05 GiB`）。

```wiki-diagram
file: core-cli-myths-vs-truth
```

余量增大也不能保证录图成功。实测 `Qwen3-0.6B` 在 `u = 0.90` 下录 `FULL` 图仍然 OOM，降到 `0.82` 后通过，录图实占 `3.90 GiB`。可以从 `0.85 ~ 0.90` 试起，结合日志调整，必要时收窄 `--compilation-config` 中的 `cudagraph_capture_sizes`（见 [ACL Graph](acl-graph.md)）。

想按自己的卡型、模型、量化和并行方案直接算一遍每卡显存，并送进 3D 机架看水位，直接打开 [推理工作台](#/tools?stage=deploy&preset=qwen3-8b)。

## 一步前向怎样分蛋糕？单步批预算与默认 2048 破案

显存稳住以后，接下来要管的是调度器每一步怎么分蛋糕。引擎每一轮前向叫做一**步（step）**，管这一步大小的是两个参数：`--max-num-batched-tokens` 规定这一步所有请求加起来最多算多少个 token，`--max-num-seqs` 规定每个 DP 副本这一步最多同时跑多少条对话（外部排队上限另由 `--max-num-queued-reqs` 控制）。

做一道十秒心算就能摸清它们的脾气。假设默认开启 [Chunked Prefill](chunked-prefill.md)（分块预填充），`--max-num-batched-tokens = 2048`、`--max-num-seqs = 256`：

- 这一步里已经有 `200` 条对话正在逐词生成（Decode）。调度器永远优先照顾已经在跑的请求：普通吐字每条先占 `1` 个名额，开投机解码验证 $K$ 个草稿词则每条占 `1 + K` 个名额，这 `200` 条先划走 `200` 个 token。
- 这时新来一条 `5,000` token 的长提示词，本步只剩 `2048 - 200 = 1848` 个名额给它算第一截。整条提示词会拆成 `1848 + 1848 + 1304` 三步算完，最后一步才吐出首字。
- 接下来两头一拧就能看见反噬：如果把 `--max-num-seqs` 调到 `1001`，已有 `1000` 条对话各解码一个词，还剩一个名额可接新请求，每步留给新请求的额度立刻缩成 `1048`，首字得拖到五步才出，同时采样器 logits 与默认录图档位显存也跟着涨；反过来，如果把 `--max-num-batched-tokens` 猛拉到 `16384` 让长文一步算完，不仅这一步耗时暴涨、把同车吐字的 `200` 条请求卡住，还会放大冷启动 `profile_run()` 的假输入宽度，从固定显存预算里等量挖走可用 KV 池（具体增幅以实机日志 `Actual usage` 为准）。

看清这层拉扯后，就能顺手解开一个几乎每个昇腾新手都遇过的怪事：**机器明明插着 64 GiB 的 Atlas A2/A3，甚至 128 GiB 以上的 950DT，为什么不传 `--max-num-batched-tokens` 时，日志里默认批预算还是 `2048`，而不是大显存卡的 `8192` 或 `16384`？** 整条求值链就藏在下面这张图里：

```wiki-diagram
file: core-cli-batch-tokens-tree
```

### 1. 参数解析早退：三档硬件表与 `device_memory` 归零

上游 vLLM 在决定默认批预算和默认并发数时，会先查设备总显存与卡名，再按容量对号入座：

- **第一档（`>= 160 GiB`，不看卡名）**：在线 API 服务（`OPENAI_API_SERVER`，如 `vllm serve`）和离线 Python 批推理（`LLM_CLASS`，如 `LLM(...)`）批预算都从 `16384` 起算，并发上限 `1024`。
- **第二档（`70 GiB` 到 `< 160 GiB`，且卡名不含 `"a100"`）**：在线 `8192`、离线 `16384`，并发上限 `1024`。
- **第三档（`< 70 GiB` 含 `64 GiB`、`70~<160 GiB` 但名含 `"a100"`，或查询失败归零）**：在线 `2048`、离线 `8192`，并发上限 **`256`**；如果调用入口未标注在线/离线场景，就退回最保守常量 `2048` 和并发 **`128`**。

问题恰好卡在**启动时序**上。标准 `vllm serve` 解析命令行参数时，还没开始派生 Worker 子进程，底层的 `torch_npu` 运行时也还没初始化（完整顺序见 [昇腾运行时与调优](ascend-runtime-and-tuning.md)）。如果这时候强行去读 NPU 显存，就会提前拉起全局设备上下文，干扰后面的多卡子进程派生。所以 `v0.34.0` 的昇腾平台干脆在 `torch_npu` 未初始化时主动抛出 `NotImplementedError`。上游捕获这个异常后，会把显存记成 `0`、卡名记成空串，于是所有标准命令行启动都稳稳落进了第三档 **`2048`**。

> **自写 Python 脚本的小差异**：如果你的外层脚本在构造引擎参数前就已经初始化了 `torch.npu`，查询就能拿到真实容量和卡名。此时 `64 GiB` 卡因为 `< 70 GiB` 依然落回 `2048`，但 `128 GiB` 卡（卡名不含 `"a100"`）会直接命中第二档 **`8192`**。想确认真实生效值，可以临时加一次 `VLLM_LOGGING_LEVEL=DEBUG`，在启动日志里搜 `Defaulting max_num_batched_tokens to`，查完记得切回 `INFO`。

### 2. 6 条顺序分支与 `max_num_seqs` 的独立缺省求值

查完硬件表之后，程序会分别记住你有没有手传 `--max-num-batched-tokens` 和 `--max-num-seqs`，然后让**没手传的那一项**独立走完下面 6 条改写。哪怕你已经手传了 `--max-num-batched-tokens`（跳过前五条批预算推算），只要没传 `--max-num-seqs`，并发上限照样会独立查表、翻倍，并在末尾被最终批预算封顶：

| 执行顺序 | 触发条件 | 对未手传项的改写 | 典型结果示例 |
|---|---|---|---|
| **分支 1：三档硬件表起算** | 未开启批式 DP MoE | 按上面三档容量表取起点（无场景兜底 `2048` / `128`） | 标准 CLI 在线从 `2048`（并发 `256`）起算 |
| **分支 2：批式 DP MoE 替代** | 开启 `use_batched_dp_moe`（多 DP 副本批量同步执行专家） | 跳过分支 1 的批预算查表，直接改从 **`256`** 起算；并发上限仍按三档表起步 | 批预算起点压低到 `256` |
| **分支 3：吞吐模式翻倍** | 传入 `--performance-mode throughput` | 对未手传项各自乘 `2`（批预算和并发上限独立翻倍） | 常规在线升到 `4096`（并发 `512`）；批式 DP MoE 升到 `512` |
| **分支 4：关分块预填充抬下限** | 传入 `--no-enable-chunked-prefill` | 整条提示词必须一步算完，批预算不得小于 `max_model_len` | `max_model_len = 8192` 时，由 `2048` 抬到 `8192` |
| **分支 5：多模态整图保底** | 多模态且属于不可切块的整图前缀模型（如 Gemma 4） | 单张大图或长音频不能拆块喂入，自动抬到单项媒体最低 token 下限（独立于[多模态特征缓存](multimodal-encoder-cache.md)） | 自动抬升以容下单条媒体输入 |
| **分支 6：总容量与并发双封顶** | 始终在末尾执行 | 未设批预算时不超过 `max_num_seqs × max_model_len`；未设 `--max-num-seqs` 时收口为 `min(max_num_seqs, max_num_batched_tokens)` | 手传批预算 `128` 且未设并发时，`max_num_seqs` 自动收口为 `128` |

### 3. 必经后置取整，以及为什么开流水线并行（PP）适合放大批预算

上游算完批预算还不算完。进入昇腾插件构造 `AscendConfig` 时，只要**序列并行**（**SP**，沿序列维切分激活摊薄显存，见 [Sequence Parallel](sequence-parallel.md)）和**预填充上下文并行**（**PCP**，`--prefill-context-parallel-size > 1`，见 [Context Parallel](context-parallel.md)）同时打开，**不管你的批预算是默认算出来的还是亲手传的**，都会强制按 $\text{TP} \times \text{PCP}$ 向上取整，保证每张卡切出来的片段长度完全一致：

$$B'_{\text{tokens}} = \left\lceil \frac{B_{\text{tokens}}}{\text{TP} \times \text{PCP}} \right\rceil \times (\text{TP} \times \text{PCP})$$

比如 `TP = 8, PCP = 2`，对齐粒度就是 `16`。如果你手传 `--max-num-batched-tokens 2050`，因为 $\lceil 2050 / 16 \rceil = 129$，启动日志会打一条告警，然后把实际批预算静默改成 `2064`。

反过来，什么时候最值得**主动把 `--max-num-batched-tokens` 调大**？单机跑长文时，把 `2048` 提到 `4096 ~ 16384` 能减少分块刀数、把矩阵计算单元喂饱。如果你还开了**流水线并行**（**PP**，`PP > 1`，把模型按层纵切到多张卡，见 [Pipeline Parallel](pipeline-parallel.md)），先估算各段的权重、缓存和词表投影峰值，再决定批预算。

- **权重和 KV 按段均摊**：$N$ 层 Transformer 分给 `PP` 段，每张卡只背大约 $1/\text{PP}$ 的层权重和每词 KV 缓存。
- **前 `PP - 1` 段省下词表头峰值**：除了最后一段，前面各段都把输出词表投影 `lm_head` 换成了空占位层，摸底试跑也跟着跳过全词表（如 Qwen3 的 `151936` 词表）采样投影。总层数不能被 `PP` 整除时，框架默认从倒数第二段往前分配余数层，专门给背着词表头的末段留喘息空间（`PP > 2` 且余数不超过 `PP - 2` 时还会避开带词嵌入表的首段，也可以用 `VLLM_PP_LAYER_PARTITION` 手动划层）。
- **按实测调整分块**。固定输入长度与到达速率，逐档调大批预算，同时看首词、逐词延迟和激活峰值。沿用旧流水线脚本时先看[动态分块流水迁移说明](dynamic-chunked-pp.md)，不要直接套用旧的放大倍数。

## 按危害等级排雷：静默失效、运行期炸雷与启动硬拦截

单卡显存和批预算都理顺了，上线前还剩最后一道关：`--compilation-config`（上游图捕获）、`--additional-config`（昇腾扩展字典，见 [Ascend 配置体系](ascend-config-system.md)）和 `--kv-transfer-config`（P/D 分离）之间的跨模块校验。

把这些暗坑按**线上排查成本从高到低**排成三档，先看全景图，再逐档扫雷：

```wiki-diagram
file: core-cli-graph-sched-matrix
```

### 1. 第一档（最危险）：不报错的静默失效与后写覆盖

图能回放、算子能融合、某个调度器最终获选，分别由不同的配置决定。

用 `cudagraph_mode` 选择[录图范围](acl-graph.md)。默认 `FULL_AND_PIECEWISE` 中的分段路径保留用户设置，常规分段编译要求 `VLLM_COMPILE`，按段运行融合。`NONE` 才会清空三项开关。`enable_super_kernel` 依赖 `enable_static_kernel`，省略前者时它跟随后者。关闭 [`enable_npugraph_ex`](npugraph-ex.md) 后仍可在预热期编译静态核。Breakable ACLGraph 默认关闭，显式设 `VLLM_USE_BREAKABLE_CUDAGRAPH=1` 后走运行时断图路径并关闭 `enable_npugraph_ex`。

**再核对硬件与特殊模式。**

- **Atlas 300I DUO（`310P`）**：芯片不支持整图融合，启动打告警并把三级融合全置 `False`。
- **昇腾 950** 的硬件档案包含 `RUNTIME_CUSTOM_OPS`，可加载自定义算子库。批不变模式仍会关闭该入口。
- **序列并行**通过 FlashComm1 等路径生效。上游已移除 `PassConfig.enable_sp`。序列并行生效时会告警并关闭 `quantized_all_reduce_config` 中的量化 All-Reduce。
- **强化学习模式 `rl_config.enabled: true`**（见 [vLLM-Ascend 用于 RL](vllm-ascend-for-rl.md)）：会强制把 `weight_nz_mode` 刷回 `0` 并先剥离 `expandable_segments`；如果没同时开 `--enable-sleep-mode` 且没有互斥项，后续初始化又会把 `expandable_segments:True` 补回来。

**多个扩展调度器共用一个 `scheduler_cls`。** 预填充端误开重算时平台会告警并关闭它。通过前置校验后，未开重算时可由 `dyntra_lb_config` 选择动态负载均衡调度器。随后若开启 `batch_job_sched_config`，批作业调度器会覆盖前序结果，具体子类取决于 `async_scheduling`。

### 2. 第二档：启动不拦、跑起来才炸的运行期雷区

- **跨机 RoCE 跑 MoE 时同开 `PP > 1` 与 `DP > 1`**：底层通信分发算子不支持，而且 `v0.34.0` **没有 Python 启动期断言拦截**，会在运行期卡死或报错。跨机 RoCE 部署 MoE 务必固定 `PP=1` 或 `DP=1`。

- **录图期 OOM 与 `DEBUG` 热路径拖慢**：水位 `u` 过高会在切完 KV 后的录图期直接爆显存；压测或生产忘了关 `VLLM_LOGGING_LEVEL=DEBUG`，热路径的高频显存查询与图指针校验会把 `910B3` TP8 的 TTFT 拖慢 **`+39.48%`**。

### 3. 第三档：启动期直接抛异常的硬拦截与 P/D 联检表

- **权重格式**。A2/A3 加载原生分块 FP8 会抛 `NotImplementedError`。可改用 BF16 或 ModelSlim 重新导出的适配权重。950 的 `fp8_mode` 默认 `mxfp8`，`native` 要求 128×128 分块且不能叠加动态 EPLB 或融合 MC2。
- **容错**。上游注册了 `--enable-fault-tolerance`，但基线 NPUWorker 拒绝 GPU sentinel，启动抛 `NotImplementedError`。`main` 的 NPU 超时联动见[容量与可靠性](inference-capacity-and-reliability.md)。

| 联检维度 | `v0.34.0` 启动期硬性拦截规则 | 修正动作 |
|---|---|---|
| **三级融合跳级与 `FA3`** | A2/A3/950 只开 `super_kernel` 却关闭 `static_kernel` 抛 `AssertionError`；未开 `--enforce-eager` 的 `FA3`（第三代闪电注意力适配层）配 `FULL_DECODE_ONLY` 抛 `ValueError`；开 `PCP > 1` 不支持 `FULL` 全路径录图 | 先开启 `enable_static_kernel`；用 `FA3` 则换回默认 `FIA`（昇腾融合推理注意力）、改 `PIECEWISE` 或加 `--enforce-eager` |
| **调度器角色与互斥门禁** | 单机混部开重算调度抛 `ValueError`；细粒度 TP（`finegrained_tp_config` 投影或前馈并行 >0）漏开重算调度报错；`short_request_first` 禁与 `batch_job_sched` 同开且禁用于解码端；`dyntra_lb` 限单机 `DP > 1` 解码端，禁与均衡调度同开 | 单实例只保留一种扩展调度策略，并核对角色（`kv_producer` / `kv_consumer`） |
| **P/D 双端并行拓扑配比** | D 端强制 **`PP_D == 1`** 且 **`PCP_D == 1`**；任意一端禁同开 `PP > 1` 与 `PCP > 1`；非 MLA 普通分离模式须满足 **`TP_P % TP_D == 0`** | D 端保持 `PP=1, PCP=1`，靠 `DP + EP` 扩吞吐；令 P 端 TP 为 D 端整数倍 |
| **GQA 配 C8 与混合量化** | `MooncakeConnector` / `V1` / `V2` 在 GQA 模型开 `enable_c8_quant: true` 抛 `ValueError`（P 端裸存 `BF16`、D 端按 `INT8` 读会字节错位） | 改用 `MooncakeLayerwiseConnector` 或关 C8；另注意 P 动 D 静注册名为 `W8A8_MIX`（非 `W8A8_PDMIX`），`cache_dtype="mxfp8"` 要求 `block_size` 为 `512` 倍数 |
| **上下文并行与 MRV2** | 昇腾统一使用二代模型运行器 MRV2；SFA（稀疏闪电注意力）复制索引器 DCP 路径只允许 `dcp_size ∈ {PCP, TP×PCP}`；GQA/MQA 同开 `PCP > 1` 与 `DCP > 1` 强制 `PCP == DCP`（草稿模型另须 `DCP <= draft_TP // total_num_kv_heads`） | 开上下文并行前核对 PCP/DCP 整除关系 |

动手上线前，可直接打开 [推理工作台](#/tools?stage=deploy&preset=qwen3-30b-a3b&tp=4&ep=1) 导入启动命令、试算单实例或 P/D 分离的并行拓扑与显存水位；想按目标查阅环境变量与 JSON 开关体系，可对照 [昇腾附加配置体系](ascend-config-system.md)。

## 三套可直接照抄的场景配置配方

下面给出三类最常见昇腾部署的可直接运行命令（不带行尾干扰注释，复制即可跑），每套下方点清关键取值的理由；上线前务必用第三段日志命令核对真实生效值。

**配方 A：单卡稠密 `Qwen3-8B`（BF16 低延迟起步）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --served-model-name qwen3-8b \
    --tensor-parallel-size 1 \
    --gpu-memory-utilization 0.85 \
    --max-model-len 16384 \
    --max-num-seqs 128 \
    --max-num-batched-tokens 4096 \
    --enable-prefix-caching \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":true,"enable_static_kernel":true}}'
```

- **为什么这样配**：单卡装得下就不拆 TP，避开 `910B3` 的 TP 负扩展；水位压在 `0.85`，为切完 KV 后的录图留足 `9.14 GiB` 名义预算外空间（扣除约 `0.38 GiB` 启动初始占用后实际空闲余量约 `8.76 GiB`）；`--max-model-len` 按业务截短到 `16384`、批预算放宽到 `4096` 减少长文分块；显式指定 `FULL_DECODE_ONLY` 只对解码录整图，再用时间线确认融合效果。

**配方 B：四卡 MoE `Qwen3-30B-A3B`（W8A8 + `TP4+EP4` 均衡生产主力）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --served-model-name qwen3-30b-a3b \
    --quantization ascend \
    --tensor-parallel-size 4 \
    --enable-expert-parallel \
    --gpu-memory-utilization 0.88 \
    --max-model-len 16384 \
    --max-num-seqs 128 \
    --max-num-batched-tokens 8192 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":true,"enable_static_kernel":true}}'
```

- **为什么这样配**：先用 ModelSlim `W8A8`（`--quantization ascend`）压低权重和带宽压力，再用 `TP=4` 配 `--enable-expert-parallel` 把路由专家均摊到四张卡；四卡权重变轻后，水位设 `0.88` 留出约 `7.32 GiB` 名义预算外空间（实际初始空闲余量约 `6.9 GiB`），同时把批预算放到 `8192` 压低长提示词首字时延。如果后续扩到八卡扛高并发或超长上下文，**须先将可见卡扩为 `export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7`**，再在配方 B 上加 `--data-parallel-size 2`（升级为 `DP2+TP4+EP8` 把单卡路由专家权重再腰斩，注意低并发下跨 DP 通信会略抬高单请求 `TPOT`），或另测模型支持的 KV 量化及上下文并行。

**配方 C：上线核验命令（核对默认批预算、四项显存实测与最终 KV 块数）**

```bash
grep -E "Defaulting max_num_batched_tokens|Actual usage:|Available KV cache memory|KV cache size|kv-cache-memory" serve.log
```

## 线上调参异常与配置边界核对

| 线上现象 / 调参目标 | `v0.34.0` 物理根因与触发边界 | 推荐核查与处置动作 |
|---|---|---|
| **切完 KV 之后录图阶段直接 OOM** | 源码默认 `gpu_memory_utilization=0.92`（在 `910B3` 可见 `60.96 GiB` 下名义余量 `4.88 GiB`，扣除启动初始占用后实际空闲余量仅约 `4.49 GiB`），图捕获在切完 KV 后占用预算外空间 | 下调 `--gpu-memory-utilization` 至 `0.85~0.90`（`FULL` 图大档位可低至 `0.82`），或收窄 `cudagraph_capture_sizes` |
| **MoE 模型四卡显存吃紧，单调 `u` 救不回来** | 权重和专家路由占了大头，调高 `u` 只会挤爆录图区 | 优先上 ModelSlim `W8A8` 量化，或扩 `DP + EP` 均摊路由专家权重（如 `30B-A3B` 单卡权重 `14.27 → 7.52 GiB`） |
| **单卡装得下却拉高 `TP`，低并发吐字反而变慢** | 每层前向多出 2 次跨卡 All-Reduce，叠加候选因素——历史镜像中的非连续 KV 视图整池复制（Eager 实测坐实，线上 `FULL` 图重放属待测候选）随每卡池变大加重（`910B3` `Qwen3-8B` `TP=1→8` `TPOT` `78.54→94.42 ms`） | 单卡够放时保持 `TP=1`，改用多副本独立实例或 DP 扩整机吞吐 |
| **开了 `enable_super_kernel` 却无加速** | `NONE` 或硬件不支持时三项关闭，普通分段编译则保留配置 | 先确认实际图模式和静态核编译日志，再比较相同批次的算子耗时 |
| **调大 `--max-num-batched-tokens` 后并发上限骤降** | 启动试跑 `profile_run()` 按批预算构造假输入，激活与工作区峰值上涨后从固定预算池等量挖走 KV 池 | 先按业务截短 `--max-model-len` 或压低单条 KV 占用，并用启动日志 `Actual usage` 核对实际扣减 |
| **压测开 `VLLM_LOGGING_LEVEL=DEBUG` 导致 TTFT 暴涨** | `DEBUG` 在热路径触发高频显存查询与图指针校验（`910B3` TP8 实测 TTFT 恶化 `+39.48%`） | 压测与生产严格保持 `INFO`，仅单次核对默认求值树时短时切 `DEBUG` |
| **脚本含 `HCCL_BUFFSIZE_EP` 等在 `vllm_ascend/envs.py` 搜不到的变量** | Python 侧 `envs.py` 仅登记框架直接读取的少量变量，其余 `HCCL_*` 与 `ASCEND_*` 可能由底层 `libhccl.so` 或 CANN 运行时直接消费 | 核对目标版本 CANN 官方手册与模型部署指南确认，勿仅凭 Python 仓未命中随手误删 |

## 对照源码

### 会报什么错

| 触发场景 | 现象（异常或静默改写） | 源码根因与修法 |
|---|---|---|
| A2/A3/950 单开 `enable_super_kernel: true` 未开 `enable_static_kernel` | 启动抛 `AssertionError: Super kernel generation requires static kernel to be enabled.` | 启用 `enable_static_kernel`，核对芯片能力 [C13] |
| `FA3`（未开 `--enforce-eager`）配 `cudagraph_mode: "FULL_DECODE_ONLY"` | 启动抛 `ValueError` 拒绝在 `FULL_DECODE_ONLY` 下录图 | 改用默认 FIA 后端、改为 `"PIECEWISE"` 或加 `--enforce-eager` [S20] |
| SFA 复制索引器路径的 DCP 大小越界 | 平台并行配置校验失败 | 核对 PCP 或 TP×PCP 的约束 [C12] |
| 多扩展调度器同时开启（如 `recompute_scheduler` + `batch_job_sched`） | 不报错，`scheduler_cls` 被后写者静默覆盖为 `BatchJobAwareScheduler`（与 `short_request_first` 同开抛 `ValueError`） | 单实例只保留一种扩展调度策略 [C11] |
| `MooncakeConnectorV1` 在 GQA 开 C8，或 D 端 `PP > 1` / `PCP > 1` | GQA+C8 抛 `ValueError`；D 端 `PP > 1` 抛 `AssertionError`、`PCP > 1` 抛 `ValueError`；跨机 RoCE MoE 同开 `PP > 1` + `DP > 1` 无启动守卫但在运行期失败 | GQA+C8 换 `MooncakeLayerwiseConnector` [C15]；D 端固定 `PP=1`、`PCP=1` 且跨机 RoCE MoE 固定 `PP=1` 或 `DP=1` [S19] |

### 源码位置

- **显存水位、定额参数、句长与调度常量**：常规模式下水位解析为 `0.92` [C31] [C1]（`faqs.md` 仍残留 `0.9` 旧文案 [S17]），显存定额参数名为 `--kv-cache-memory-bytes`（`kv_cache_memory_bytes`）[C2]；`--max-model-len` 默认推导与越界检查见 `model.py` [C3]；`NPUWorker.determine_available_memory` 扣减权重、激活峰值与非 Torch 增量见 `worker.py` [C16]；调度默认常量 `2048` / `256` / `128` 与 `max_num_queued_reqs` 见 `scheduler.py` [C4]，V1 调度器先扣 `RUNNING` 请求见 `v1/core/sched/scheduler.py` [C9]。
- **批预算 6 分支与并行联动**：`NPUPlatform.get_device_total_memory()` 在 `torch_npu` 未初始化时抛 `NotImplementedError` [C10]，触发 `EngineArgs.get_batch_defaults()` 显存归零与三档查表 [C7]，随后由 `_set_default_max_num_seqs_and_batched_tokens_args()` 顺序走完 6 分支 [C8]。开启 `PP > 1` 的层段与末段 `lm_head` 划分见官方文档 [S18]，调度策略联检见 [C21]；`SP + PCP` 向上取整写回及量化通信互斥见 `ascend_config.py` [C14]。
- **图编译、调度覆盖与跨实例护栏**：`CUDAGraphMode` 枚举与分段判定见 `compilation.py` [C5]，上游默认 `cudagraph_mode = FULL_AND_PIECEWISE` 见 `vllm.py` [C6]；融合依赖、分段编译与关闭图模式时的重置、扩展调度器后写覆盖链、`PCP/DCP` 约束、以及 Mooncake GQA+C8 拦截见上方报错对照表对应源码锚点。
- HIF8 的平台注册见 [C36]，配方和互斥条件见 [C22][C24]，容错开关与 Worker 拒绝分支见 [C26]。Breakable 路径见 [C30]，FP8 与设备能力见 [C32]。
- **实测与待核边界**：`Ascend 910B3` 可见显存 `60.96 GiB`、`Qwen3-8B` `TP=1..8` 与 `Qwen3-30B-A3B` `TP4+EP4 / DP2+TP4+EP8` 实测对账及 Qwen3-0.6B 录图 OOM 均来自历史镜像的[Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)。名义余量按可见总量与水位计算 [D]。放大批预算后的具体激活增幅随模型维度与算子而变，自定义外层 Python 脚本是否提前初始化 `torch_npu` 及未在 `envs.py` 注册的 `HCCL_*` / `ASCEND_*` 变量是否被目标版本 CANN 消费，需结合实机日志与 CANN 手册确认 [I]。
