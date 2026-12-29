---
id: glm-5-3-flash-kv-and-mtp
title: GLM-5.3-Flash 分册三：异构双池 KV 状态、稀疏读取与 MTP 验稿回退
type: concept
origin: direct
summary: >-
  沿双机 16 卡的一条请求追踪 KDA 状态、稀疏 MLA 历史和 MTP 候选如何借块、验稿与回退，再看环形尾状态和独立草稿组怎样改变显存预算。
aliases:
  - GLM 双池状态与 MTP
  - GLM KV cache
  - GLM 混合模型缓存
  - glm5next cache_config
  - IndexerKPoolMLACacheLayer
  - 双池状态与投机草稿
chapters:
  - '09'
order: 130
sources:
  - 'https://huggingface.co/zai-org/GLM-5.3-Flash/blob/690b705278a3a58e538fcb37c2ca8b5f9511213c/config.json'
  - 'https://github.com/vllm-project/vllm-ascend/blob/0576b6471c7a35707920a665352391d33c77451c/docs/source/tutorials/models/GLM5.3-Flash.md'
  - 'vllm@0fc695fc:vllm/v1/core/kv_cache_manager.py#L198-L269'
  - 'vllm@0fc695fc:vllm/v1/core/sched/scheduler.py#L1414-L1436'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/indexer_kpool_mla.py#L69-L134'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L261-L362'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/kimi_kda_state.py#L9-L32'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/kimi_kda.py#L398-L474'
  - 'vllm-ascend@db701c1f:vllm_ascend/attention/indexer_kpool_mla_v1.py#L130-L146'
  - 'vllm-ascend@db701c1f:vllm_ascend/attention/indexer_kpool_mla_v1.py#L800-L855'
  - 'vllm-ascend@db701c1f:vllm_ascend/patch/platform/patch_mamba_config.py#L88-L160'
  - 'vllm-ascend@db701c1f:vllm_ascend/patch/platform/patch_kv_cache_utils.py#L664-L698'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/cache_config.py#L40-L55'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/cache_config.py#L98-L163'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/attention.py#L51-L115'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_mamba_config.py#L104-L140'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/cache_config.py#L396-L406'
  - 'vllm-ascend@d9945916:vllm_ascend/models/glm5next/cache_config.py#L396-L406'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kv_cache.py#L28-L43'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kv_cache.py#L187-L217'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_mamba_manager.py#L48-L92'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/mtp.py#L119-L133'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/cache_config.py#L140-L211'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kda.py#L831-L848'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: kv-cache
    kind: variant-of
    note: 标准 GQA 只存随位置线性增长的 K/V；本分册展开 GLM-5.3-Flash 将线性状态、稀疏 MLA 潜向量与 MTP 候选页装进同一缓存池的异构特例
  - to: glm-5-3-flash-two-node
    kind: builds-on
    note: 沿用双机 16 卡（TP8/DP2/EP16）与 3,855/3,908 块池预算前提，细化每类状态的字节构成与跨卡归属
  - to: one-request
    kind: builds-on
    note: 承接示例请求 R1 的 15 块首步借用与 A6 验证更新，讲清被拒草稿在 MLA 与 KDA 里的不同回退机制
  - to: mla
    kind: builds-on
    note: 12 层稀疏 MLA 采用 512 维无 RoPE 潜向量加 kpool 索引缓存，单步最多读取 2,051 个历史位置
  - to: linear-attention
    kind: builds-on
    note: 34 层 KDA 按请求维护定长递推矩阵与短卷积状态，并为 3 个 MTP 候选各预留独立状态页
  - to: speculative-decoding
    kind: builds-on
    note: MTP 一次猜 3 个候选词使单步验证 4 个位置，直接决定 KDA 多页预留与验稿回退路径
  - to: kv-cache-spec
    kind: variant-of
    note: 承接 GLM 两档物理页、24 片显存共享、5 缓存组与 block_size 五种含义及回写边界
  - to: block-table
    kind: variant-of
    note: 承接 GLM 5 张块表、640 展开 5×128 kernel 块与 4.19 MiB 表容量账
  - to: vllm-kv-block-allocation
    kind: variant-of
    note: 承接 R1 15 块首借、尾状态持块公式、6,000 token 预填充脉冲与抢占重入 2,167 块预检
  - to: prefix-caching
    kind: variant-of
    note: 承接 GLM 显式开启前缀缓存后 align 模式、指纹粒度 4 与 640 公共恢复边界
  - to: async-scheduling
    kind: variant-of
    note: 承接 GLM 异步调度 MTP 1+3 占位销账与昇腾关闭 DBO 边界
  - to: streaming-output
    kind: variant-of
    note: 承接单前端汇入双 DP 组、MTP 1–4 词 SSE 片段与思考标签/工具流补丁
  - to: request-teardown
    kind: variant-of
    note: 承接 R1 长度到限时引擎、Worker、前端三处清理与 16–17 块归还分流
  - to: chunked-prefill
    kind: variant-of
    note: 承接 20,000 token 按 8,144/8,144/3,712 切三步及尾状态 2,038 块瞬时尖峰
  - to: kv-cache-quantization
    kind: variant-of
    note: 承接稀疏 MLA 主缓存 1 字节假设下逻辑块重算至 1,152 token 的混合重定块推演
  - to: api-server-entry
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash 单前端汇入双 DP 组、MTP 多词 SSE 与思考/工具流补丁
  - to: batch-job-aware-scheduler
    kind: variant-of
    note: 本分册承接 GLM-5.3-Flash 五组异构缓存场景下的准入估算偏差对照
  - to: short-request-first
    kind: variant-of
    note: 本分册承接 GLM-5.3-Flash 双机 MTP 场景下的三步排队对照推演
  - to: vllm-engine-core
    kind: variant-of
    note: 本分册承接双机 GLM-5.3-Flash 的异步 MTP 1+3 占位销账与双 EngineCore 逐圈推进
  - to: vllm-scheduler
    kind: variant-of
    note: 本分册承接双机 16 卡 GLM-5.3-Flash 的 8192/32 预算、5 组借块与 20K 分块脉冲
  - to: glm-5-3-flash-attention-and-dsa
    kind: builds-on
    note: 承接分册一的两类注意力与 MTP 草稿层状态结构，在统一物理块池内展开 5 缓存组分配与验稿回退核算
  - to: concurrent-requests
    kind: builds-on
    note: 展开场景 M 尾状态 1,501 块瞬时脉冲、抢占重入 2,167 块预检与 MTP 验稿回退的完整推导
contradicts: []
updated: '2026-12-29'
---

标准 GQA 模型只需在缓存池里逐位置追加 `K`、`V`；`GLM-5.3-Flash` 则把 `34` 层 KDA 线性状态、`12` 层稀疏 MLA 潜向量和 MTP 草稿层装进了同一个缓存池。本分册沿用双机 16 卡历史绑定案例（`TP8 / DP2 / EP16`，MTP 一次猜 `3` 个候选，控制流 `vllm@0fc695fc` + 执行侧 `vllm-ascend@db701c1f`，部署前提见[我们的部署](glm-5-3-flash-two-node.md#部署前提)，七站主线见[一条请求](one-request.md#第-2-站-调度4-个-token-的预算和-15-个块号)），集中算清按位置与按请求两本状态账、640→5×128 双尺度分块与验稿回退闭环。

## 混合模型到底要保留哪几类状态？

**`GLM-5.3-Flash` 在同一个块池里同时管理两类截然不同的历史**：主干 `45` 层含 `34` 层 KDA（按请求保存定长状态）与 `11` 层稀疏 MLA（按位置追加历史），接在主干后的第 `45` 号 MTP 层同样是带 indexer 的稀疏 MLA，因此按位置增长的共 `12` 层。每层稀疏 MLA 除保存潜向量外，还由 indexer 每 `4` 个相邻位置合并（kpool）留一条池 K，并用尾状态暂存尚未凑满 `4` 个的最新位置（KDA 形状推导见[一条请求的 KDA 一节](one-request.md#34-层-kda)）：

| 状态对象 | 所在层数 | 保存内容与精度 | 本部署每卡大小 |
| --- | --- | --- | --- |
| **MLA 潜向量** | `12` 层 MLA | 每位置 1 条 `512` 维潜向量（RoPE 段宽为 `0`），BF16 | `1,024 B / token / 层`（随长度增长） |
| **indexer 缓存** | 同上 | 每 `4` 个位置按门控加权合成 1 条 `128` 维池 K（无 RoPE），BF16 | `256 B / 池`，折合 `64 B / token / 层` |
| **indexer 尾状态** | 同上 | 未凑满一池的最近位置 K 与门控分数，FP32 | `4,096 B / 请求 / 层`（不随长度增长） |
| **KDA 递推状态** | `34` 层 KDA | 本卡分担的 `8` 个头各一个 `128 × 128` 矩阵，FP32 | `524,288 B / 请求 / 层` |
| **KDA 卷积状态** | 同上 | 短卷积最近 `3` 个位置外加 `3` 个候选槽位，BF16 | `36,864 B / 请求 / 层` |

把按位置增长与按请求定长两笔账拆开看最清楚：

- **按位置增长项（MLA 潜向量 + indexer 池 K）**：`12` 层合计 **`13,056 B`（`12.75 KiB`）/ token / 卡**（推导见[占住一个块号要用多少显存](glm-5-3-flash-two-node.md#占住一个块号要用多少显存)）。满长 `133,120` token 时每卡约 `1.619 GiB`，一个 `640` 格逻辑块装满为 `8,355,840 B`。
- **按请求定长项与物理页补齐**：`12` 层尾状态有效容量合计 `48 KiB`（按 `4` token 一块分配，R1 首步拿 `2` 块）。KDA 两份有效状态每层 `561,152 B`（`34` 层约 `18.2 MiB`），为与 MLA 共用同尺寸物理页需补齐到 `655,360 B / 页`，再为 MTP 的 `3` 个候选各多留 1 页（每请求 `4` 页）。由此 **`34` 层 KDA 补齐页子账达约 `85.0 MiB / 请求 / 卡`**（按 MLA 每位置均值 `13,056 B/token` 折合约 `6,827` 个 token；若改按物理池真实占用的 `12` 个块号 = `95.625 MiB` 与 MLA full 组每 `640` token 递增 `1` 块同口径对照，两者在完整 `12` 块对应的离散区间 $S \in [7{,}041,\; 7{,}680]$ token 处打平，预算推导见[剩下的显存变成多少 KV cache](glm-5-3-flash-two-node.md#剩下的显存变成多少-kv-cache)）。
- **`5` 个缓存组与对齐边界**：调度器将上述状态划为 `5` 个缓存组——MLA 与 indexer 共属 `full` 组（`640` tok/块），`34` 层 KDA 分 `3` 组（每请求 `4` 块），尾状态单独 `1` 组（`4` tok/块）。恢复请求或跨请求前缀复用时，五类状态必须停在同一有效边界上。

## 每步读多少：稀疏 MLA 只读挑中的位置

**`GLM-5.3-Flash` 的稀疏 MLA 先由 indexer 扫过全部池 K（每条 `256 B`）打分，每个查询位置最多只读 `2,051` 个历史位置**：选中的 `512` 个池展开为 `2,048` 个位置，外加至多 `3` 个未凑满一池的最新位置；在满长 `133,120` token 下，单查询仅读全部历史的约 `1/65`。

R1 开启 MTP 验证「`1` 个确定词 + `3` 个候选」时单步有 `4` 个查询位置，读取上限按每个查询位置分别计算（详见[分册一：Lightning Indexer 选块](glm-5-3-flash-attention-and-dsa.md#lightning-indexer-与-kpool-压池如何从-133k-历史挑出-2051-个位置)）。`34` 层 KDA 则每步原地读写定长状态，访存流量不随序列长度增长。

## 双尺度分块、跨卡归属与 A6 验稿回退闭环

在这套部署里，`EngineCore` 在 CPU 侧按 **`640` token 的逻辑块**分配块号，稀疏注意力算子则按 **`128` token 的 kernel 块**读取，`1` 个逻辑块恰好拆成 `5` 个连续的 `128` 块（详见[为什么逻辑块是 640](glm-5-3-flash-two-node.md#为什么一个逻辑块是-640-个-token)、[第 3 站](one-request.md#第-3-站-准备输入一份计划发给-8-个-worker)与[分配块与内核页](block-table.md#分配块与内核页可能不同)）。按权重 `21 GiB` 计，每卡缓存池切成 **`3,855` 块**（每块约 `7.969 MiB`）；若仅扣语言权重子账、未扣视觉塔等项则为 `3,908` 块（见[两种块数](glm-5-3-flash-two-node.md#两种块数各在什么时候用)）。

落到示例请求 `R1`（分在 `DP0` 所在机器的 8 个 Worker，另一台机器在 MoE 层跨机算专家时拿不到 `R1` 的缓存），跨卡归属与完整生命周期如下：

- **机内跨卡归属**：MLA 潜向量与[零维 NoPE](glm-5-3-flash-attention-and-dsa.md#稀疏-mla-与零维-nope潜向量压缩矩阵吸收与非-gqa-路线) 的 indexer K 在机内 `TP8` 间整份复制、卡内直写零跨卡通信（输出投影后的 All-Reduce 属[张量并行层计算](tensor-parallel.md)）。KDA 按头切分，每卡管 `8` 个头并原地更新[短卷积与递推矩阵](glm-5-3-flash-attention-and-dsa.md#34-层-kda-线性注意力门控增量更新短卷积与定长状态账)；层间[隐藏向量与 mHC 四路残差](glm-5-3-flash-mhc-and-moe.md#mhc-四流残差与-sinkhorn-混合45-层异构主干如何稳定传递表示)用完即释，不进缓存。
- **首步占块与满长上限**：`R1` 首步占 `15` 个块号（完整拆账见[第 2 站：15 个块号分配](one-request.md#第-2-站-调度4-个-token-的预算和-15-个块号)，约 `119.5 MiB/卡`），decode 期持有 `16–17` 块并在结束时一次还清（多词收尾见下文[多词流式收尾](#mtp-自回归草拟异步占位销账与多词流式收尾)）。`4` 个位置在 `11` 层主干与[第 5 站](one-request.md#第-5-站-采样与-mtp-草拟选出-y₀再猜-3-个)首遍 MTP 草拟共写入 **`52,224 B`（约 `51 KiB`）** 按位置数据（`640` 格块利用率仅 `0.6%`，见[一次前向的通信账](one-request.md#一次前向的通信账)），同时原地改写 KDA 与尾状态。满长 `133,120` 请求受 `--max-model-len = 133,120` 封顶（full 组封顶 `208` 块、KDA 固定 `12` 块），按尾状态 `2–4` 块共需 **`222–224` 块**（如末端 $c = 133{,}115, n = 4$ 仅占 `2` 块尾状态得 `222` 块 ≈ `1.728 GiB/卡`；而 $c = 133{,}110, n = 4$ 占满 `4` 块尾状态得完整 decode 步真正上界 **`224` 块 ≈ `1.743 GiB/卡`**），两种口径静态除 `3,855`（扣 1 个 `null_block` 余 `3,854`）上限均为 `17` 条。
- **A6 验稿回退**：到 **A6**（对应[一条请求](one-request.md#第二圈和第三圈decode-步一次验证-1--3-个-token)第 6 站结果更新，全站总览记作 `A6`）验证更新时，被拒候选在 MLA 中仅回退进度计数 `num_computed_tokens`、下步原地覆盖；在 KDA 中则直接选出对应接受数的候选页 `p₀..p₃` 续算，弃用其余候选页（调用与补丁边界见[请求调用链](request-call-chain.md)、[配置系统](ascend-config-system.md)与[patch 系统](ascend-patch-system.md)）：

```wiki-diagram
file: kv-cache-lifecycle
```

## 5 缓存组规格协商、块表写入与前缀复用边界

**两档物理页与 24 片显存共享。** 标准模型只有一个统一块长与一档页大小；而 `GLM-5.3-Flash` 把「分配逻辑块（`640`）」「物理页（大页 `655,360 B` + 小页 `40,960 B`）」「算子内核块（`128`）」拆成三层。启动配置阶段，补丁从 KDA 单层每卡净状态 `561,152 B` 倒推出能装下整份状态且被 SFA 内核块 `128` 整除的最小逻辑块长 `640`（使热点 MLA 页零填充，将 `14.4%` 补齐空白留给每请求一份的 KDA），随后按角色将 `12` 层 MLA（`11` 主干 + `1` MTP）的三份规格与 `34` 层 KDA 编成两档物理页、共 **`24` 片显存**（`12` 片大页由 MLA 与 `3` 组 KDA 共用，`12` 片小页由索引器 K 与尾状态共用）及 `5` 个缓存组（`1` full + `1` 尾状态 + `3` KDA 按 `12/11/11` 层分组）。先看 `5` 个缓存组各自声明的规格与页字节构成：

```wiki-diagram
file: kv-cache-spec
```

再顺着启动期规格协商流，追踪引擎怎样从各层上报规格推导出统一物理页尺寸与分组：

```wiki-diagram
file: kv-cache-spec-flow
```

最后落到设备显存物理排布上，`12` 片大页与 `12` 片小页共 `24` 片共享显存张量如何被 `5` 个组交错切分一目了然：

```wiki-diagram
file: kv-cache-spec-fig-24-slabs
```

读日志与源码时，必须分清 `block_size` 在这套混合架构里的**五种含义**——且历史镜像 `0fc695fc + db701c1f` 启动期会把 `CacheConfig.block_size` 先从默认 `16` 改为 `640`，建完 KV 配置后再按各组最小值回写成 **`4`**（补丁专门绕开该回写值改取最小公倍数，切勿把回写 `4` 当成主逻辑块）：

| `block_size` 含义 | 数值 | 使用方与作用 |
| --- | --- | --- |
| **逻辑块** | `640` 位置 | KV 池分配、full 组（MLA 与索引器 K）与容量核算 |
| **kernel 块** | `128` 位置 | 昇腾 SFA 稀疏注意力算子读取单位，`1` 逻辑块展开为 `5` 格 |
| **尾状态组的块** | `4` 位置 | 等于 kpool 压缩比与滑动窗口宽度 |
| **KDA 组的块** | `133,120` 位置 | 等于最长上下文（一请求一页）；开前缀对齐或 KV 传输时改回 `640` |
| **调度器的块** | `133,120` 位置 | 各组块长最小公倍数，供前缀命中取整与启动期整除校验 |

```wiki-diagram
file: kv-cache-spec-fig-hybrid-alignment
```

**5 张块表、零搬运展开与 4.19 MiB 表容量。** `DP0` 的 `8` 个 Worker 各自维护结构一致的 `5` 张块表：R1 首步借到的 `15` 块按组写入（full `1` 块、尾状态 `2` 块、KDA 三组各 `4` 块）。full 组每个逻辑块号 $b$ 在表里零搬运展开为连续 `5` 个 kernel 块号 $5b \dots 5b+4$，算出的槽位与按 `640` 直算完全恒等；索引器 K 则每隔 `5` 格除以 `5` 折回 $b$，仅每第 `4` 个位置写压缩条目（其余写 `-1`）；KDA 三组不算槽位、块号直当状态页编号：

$$\text{slot}(p) = \left(5b + \left\lfloor\frac{p \bmod 640}{128}\right\rfloor\right) \times 128 + (p \bmod 128) = 640b + (p \bmod 640)$$

```wiki-diagram
file: block-table-flow
```

按最大长度 `133,120` 与并发上限 `32` 行、`int32`（`4 B/格`）核算 `5` 张块表总容量：full 组每行 `208 × 5 = 1,040` 格（`4,160 B`）、尾状态组每行 `33,280` 格（`130 KiB`）、3 个 KDA 组各 `4` 格（`16 B`），`32` 行合计仅 **`4.19 MiB`**（NPU 与 CPU 各一份），但 R1 每步拷表约 `134 KiB` 中尾状态组独占 `97%`。

**动态借还、尾状态脉冲与抢占重入代价。** 按 `3,855` 块（扣 `1` 个 `null_block` 余 `3,854` 块）算，记受上下文上限 `--max-model-len = 133,120` 截断的拟申请总位置数为 $S = \min(c + n + 3,\; 133{,}120)$（从而 full 组块数 $\lceil S / 640 \rceil$ 严格封顶于 `208` 块），单条完整 decode 步上界为 `208 + 12 + 4 = 224` 块（出现在 $c = 133{,}110, n = 4$；静态预留 `17` 条），按需借块供 `32` 条先扣 `512` 块状态后池级理论均摊 `66,840 token/条`（仍须逐条向上取整 `640` 核对）。运行中 full 组仅跨 `640` 边界才补借、KDA 组首步借齐后不再借（但 `db701c1f` 的 `AscendMambaManager` 准入求和每组多报 `+1`、三组共 `+3` 块使抢占提前约 `3` 块），而尾状态组边借边还并在常规 decode 下按 $c \bmod 4$ 在 `3` 或 `4` 块间波动（$c \bmod 4 = 2$ 跨 `4` 块；临近满长上限被 $S \le 133{,}120$ 截断时如 $c = 133{,}115, n = 4$ 可回落至 `2` 块、总计 `222` 块）：

$$B_{\text{tail}}(c, n) = \left\lceil \frac{\min(c + n + 3,\; 133{,}120)}{4} \right\rceil - \left\lfloor \frac{\max(0,\; c - 3)}{4} \right\rfloor$$

单步 prefill `6,000` token 时，尾状态组当步瞬时借走 **`1,501` 块**（占池近四成），下一步转 decode 立刻归还 `1,499` 块回落至 `3` 块。一旦池满触发抢占（约 `32` 条均值推至 `67,000` 附近），因前缀缓存默认关闭，被逐请求释放 `120–121` 块（含 `12` 块不可逆 KDA 状态）须从头重算，且退回 `waiting` 后开启完整序列预检须一次通过 `105 full + 12 KDA + 2,050 尾状态 = 2,167` 块门槛：

```wiki-diagram
file: block-allocation-flow
```

把上面的通用借还机制落回双机 `GLM-5.3-Flash` 的 `3,855` 块物理池，就能在同一张切片快照里看清 `R1` 首步 `15` 块、`6,000` token 预填充 `1,501` 块尾状态脉冲与 `67K` 抢占重入 `2,167` 块预检的真实量级：

```wiki-diagram
file: vllm-kv-block-fig-glm-hetero-snapshot
```

**显式开启前缀缓存（Prefix Caching）的公共边界。** 历史镜像将混合模型默认关闭前缀缓存；若显式传入 `--enable-prefix-caching`，KDA 会自动切为 `align` 模式（强制要求开启 chunked prefill）、KDA 块长改为 `640`、指纹粒度缩为最大公约数 `4`，但调度器在 `5` 组间循环只能缩短候选长度——由于 full 组按 `640` 整块核验、KDA 只在 `640` 边界留档，最终公共恢复边界始终是 **`640` 的整数倍**（不足 `640` token 零收益）：

```wiki-diagram
file: prefix-caching-flow
```

## MTP 自回归草拟、异步占位销账与多词流式收尾

**MTP 连跑 3 遍与图模式边界。** 双机案例开启 `--speculative-config`（旧名 `deepseek_mtp` 自动改名 `mtp`），使用模型自带的第 `45` 号稀疏 MLA + MoE 单流残差层（共享主模型词表头），每步在 `45` 层主干验证 `1 + 3 = 4` 个位置后再连跑 `3` 遍草稿，整步合计 **`45 + 3 × 1 = 48` 层**；满载 `32` 条请求每步验证 `32 × 4 = 128` 位置（恰好等于最大录图档位，单步产出 `32–128` token）：

```wiki-diagram
file: speculative-decoding-flow
```

- **图补齐放大 4 倍与历史草稿强制 eager**：主模型在 `FULL_DECODE_ONLY` 下录 `4/8/16/32/64/96/128` 七档（均为 `4` 的倍数，且 `1+3=4 <= 16` 满足昇腾融合注意力上限）。`12` 条请求不开 MTP 补 `12 → 16`（空跑 `4` 格），开 MTP 后补 `48 → 64`（空跑 `16` 格、浪费放大 `4` 倍），且双 DP 组须对齐到较大宽度、空闲组也要带着草稿层陪跑。在历史镜像 `db701c1f` 中，通用草稿图未适配多缓存组与稀疏状态，草稿层强制回退 eager（官方命令亦显式设 `"enforce_eager": true`），每遍草稿完整重跑稀疏 MLA 索引器并各做两次 TP8 通信。
- **KDA 验稿选槽规则**：Worker 统计本步验证输出中的非占位有效 token 数 $a$（含补抽或 bonus，不同于只计接受草稿的 $A$），KDA 直接从状态索引表取第 `a - 1` 项作为下一步初态（若处于 `align` 模式且已搬入新保留槽则重置 $a=1$ 取第 `0` 项）。

**异步调度占位销账与昇腾关闭 DBO。** 双机命令未显式关闭异步调度，因 MTP 属允许名单且多进程执行器支持，引擎自动启用异步调度（而上游面向跨机 EP 的 **DBO**，即双微批计算通信重叠，在昇腾平台初始化时会被强制置 `enable_dbo=False` 关闭）。在异步模式下，两个 `EngineCore` 各维护最多 `2` 批队列：R1 连续 decode 时输出占位恒稳定在 `4`、调度侧「已算」总比同步口径超前 `4` 个在途位置。当第 `2` 步回报「接受 `1` 个、拒 `2` 个」时，调度器做两次减账，同时 Worker 在卡上先修正设备已算数使第 `3` 步位置从 `8–11` 回退至 `6–9` 原地覆盖：

$$\text{已算}_{\text{new}} = 12 - 2 = 10, \qquad \text{输出占位}_{\text{new}} = 8 - 2 - 2 = 4$$

```wiki-diagram
file: async-scheduling-fig-inflight-ledger
```

**单前端汇入、MTP 多词 SSE 与长度到限收尾。** 双机仅在 `node0` 启动 `1` 个 `API server`，`DP0` 与 `DP1` 的结果全部经 **ZMQ**（跨进程消息队列）汇入该前端做反分词与 **SSE**（Server-Sent Events，HTTP 服务端流式推送）。被拒草稿绝不离开引擎，前端单帧可携带 `1–4` 个确定 token（例如 R1 前三圈按教学假设产出 `1 + 2 + 4 = 7` 个 token）。GLM 模板末尾附 `<think>`，`<think>`/`</think>`（编号 `154841`/`154842`）在分词器里 `special=false`，未配 `--reasoning-parser glm45` 时思考文字与答案一并落入 `content`；`db701c1f` 另为工具调用增加拆帧补丁，把末段工具参数与 `finish_reason: "tool_calls"` 拆成两帧推送：

```wiki-diagram
file: streaming-output-fig-mtp-reasoning
```

设 R1 的 `max_tokens = 200`，末圈前已出 `197` 枚、本圈验出 `4` 枚：引擎追加到 `200` 判 `length` 并只发前 `3` 枚，同一步按组倒序还回 **`16–17` 块**（full `1` 块与 KDA `12` 块回队尾，无哈希尾状态 `3–4` 块**插回队头**）；`node0` 的 `8` 个 Worker 等下份（异步下为再下一份）调度清单才删批次行，`node1` 全程不受影响；前端推出 `length` 末帧与 `[DONE]` 后删 DP 路由表项（若切换 PD 分离，prefill 源块须延迟至跨机传完再还）。

## 混合模型批调度偏差与 KV 量化重定块推演

**20,000 token 分块预填充与尾状态 2,038 块尖峰。** 双机每组配置预算 `8,192`、上限 `32` 条、每条 decode 占 `4` 格，因此新提示词超过 `8192 - 4 × 在跑数`（最低 `8,068`）才触发分块。将场景 M 新请求换为 `20,000` token（同批 `12` 条 decode 占 `48` 格），前两步各算 `8,144`、第 `3` 步算 `3,712`（走 eager、整步超 `128` 门槛切 AllGather 路径，切点不对齐 `640` 块）。由于尾状态组块长仅 `4` 格且需预留 `3` 格 MTP 槽，第 `1、2、3` 步尾状态组分别临时借走 **`2,037`、`2,038`、`930` 块**（第 `2` 步峰值 `2,038` 块折合 `15.9 GiB`，第 `1` 步 `2,037` 块亦达 `15.9 GiB`，均一口气吃掉 `3,855` 块池子过半），第 `4` 步转 decode 后才回落至 `3` 块：

```wiki-diagram
file: chunked-prefill-fig-glm-spike
```

**短请求优先（SRF）与批作业感知调度器在混合模型上的偏差。** 历史镜像 `db701c1f` 没有这两类调度器。下面把 `v0.34.0` 的排序规则代入历史五组布局做反事实推演，保留原有块长和尾状态开销，以便单独观察排序影响。
- **SRF 三步排队对照**：`12` 条 decode 占 `48` 格下，若 `20,000` 长提示词与 `4` token 短请求同时入队，**FCFS**（先来先服务）会让短请求等到第 `3` 步末才出首字；开启 SRF（默认门槛 `256`）后短请求在第 `1` 步即拿走 `4` 格出字（提前 `2` 步），而长文第 `1、2` 步各让出 `4` 格（算 `8,140`）仍在第 `3` 步算完（注意第 `1` 步仍是 `8,192` 大混合步，步数提前不等于只算 `4` 格的毫秒耗时）：

```wiki-diagram
file: short-request-first-fig-glm-3step
```

- **批作业感知调度器的多组失准**：该调度器在准入阶段假设全模型统一每块装 `B` 个 token（代码取调度器块长 `133,120`，使 `running` 预留退化为常量 `2` 块、永远长作业优先）；即便改按 full 组 `640` 算，也把 `6,000` token 新请求估成仅需 `10` 块，比真实 `5` 组需求 **`1,523` 块**（`10 full + 12 KDA + 1,501 尾状态`）偏小两个数量级（仅影响第二阶段排序估算，真实分配交回上游仍按 `5` 组核对）：

```wiki-diagram
file: batch-job-aware-fig-hybrid-mismatch
```

**为什么稀疏 MLA 主缓存压到 1 字节，总块数仍不会翻倍？** 在 `db701c1f` 中，公开两版 W8A8 描述文件（`9e55cbc8` / `3121f187`）均未登记 C8 / FA / 索引器缓存量化条目，且主缓存通过三处代码锁死 `BF16`（缓存层硬编码 `BF16`、后端构造时强关 `enable_sparse_sfa_c8`/`enable_sparse_li_c8` 开关［若叠加 `c8_enable_reshape_optim` 会直接抛 `ValueError`］、平台遇 `index_topk` 改回模型精度；A2 混部也不满足 FA 量化 decode consumer 角色）。即便做静态假设将 `512` 维潜向量压到 `1 B / 元素`（每 token `512 B`），因为逻辑块必须装得下一层每卡 `561,152 B` 的 KDA 状态且为 `128` 整数倍，逻辑块会被迫重算涨至 **`1,152` token**：

$$n_{\text{kblk}} = \left\lceil \frac{561{,}152}{128 \times 512} \right\rceil = \lceil 8.5625 \rceil = 9, \qquad B_{\text{logical}} = 128 \times 9 = 1{,}152\text{ token}$$

同时 KDA 固定占用的 `12` 个块号不会因压缩潜向量而缩小，因此「潜向量字节减半」绝不等于「总块数翻倍」或「并发翻倍」：

```wiki-diagram
file: kv-cache-quant-fig-glm-block-realign
```

**实际部署 `v0.34.0` 时，先换掉尾状态的计费方式。** 每条请求持有一个私有环形块，容纳未压满的一组和待验证的草稿行，防止拒稿后覆盖仍需读取的历史。这个块不参与前缀复用。MTP 的 `glm5next_mtp_eh_norm` 合并拼接前的归一化，但不能用 MTP 层数直接推断 `draft_groups` 数量。缓存规划器先识别主 MLA、压缩索引与尾状态，再为剩余的草稿规格逐项建组，按页大小和层数另计。因此不能把历史预填充的 `2,038` 块尖峰当作现役需求。

KDA 准入时，`AscendMambaManager` 优先读取本地计算进度。只有同时存在外部命中和本轮新增计算时，才为同步加载多计一块。本地续算不会因这条规则每组多报一块。打开 ReplaySSM 后，MRV2 在拒绝采样结束后提交已接受行的递推更新，避免把未接受的草稿当作历史。

## 生产边界与防坑速查表

管理 `GLM-5.3-Flash` 的五组异构缓存池、尾状态脉冲与异步 MTP 调度时，重点核对以下六类防坑边界（多卡集合通信与 MC2 切换边界见[分册四](glm-5-3-flash-parallel-comm.md)，骨干与位掩码边界见[分册二](glm-5-3-flash-mhc-and-moe.md)）：

| 场景 / 常见坑点 | 历史绑定基线（`db701c1f`） | `v0.34.0` 社区演进（`glm5next`） | 工程处置要点 |
| --- | --- | --- | --- |
| **逻辑块长自动对齐** | 仅按 `128` 整数倍向上取整至 `640`，无 `lcm` 对齐 | 按 `lcm(128, index_kpool * 16)` 向上对齐；开启紧凑打包 **SFA C8**（稀疏融合注意力主缓存 8 位整数量化，`sfa_c8_packed`）时通过 `min(attn_block_size, c8_block_size)` 封顶，结果取决于实际页规格 | 勿强行传入非 `128` 整数倍 `--block-size`，否则启动期直接报错 |
| **主缓存精度与量化** | `IndexerKPoolMLACacheLayer` 主缓存写死 `bfloat16` | 支持 `SFA C8` 紧凑量化路径与大小两类物理页拆分 | 升级 `v0.34.0` 后需按新 `glm5next/cache_config.py` 重新核计块数，不能直接沿用历史首步 `15` 块的预算 |
| **缓存角色顺序与校验报错** | 缺 `cache_config`、三类角色顺序与 `("kv", "indexer_state", "indexer")` 不符或 KDA 批大小不一致时直接报错 | `glm5next/cache_config.py` 缺主 MLA、压缩索引或 `indexer_tail` 规格、层号不匹配或主/索引逻辑块长不一致时抛 `ValueError` | 遇此类报错先查模型补丁与分组规格，单靠调大显存无法解决 |
| **MTP 草稿缓存组演进** | 主干与 MTP 共享 `5` 组布局 | `v0.34.0` 与 `main` 在 `_Glm5NextCacheLayout` 中独立拆出 `draft_groups` | 升级 `v0.34.0+` 观察日志中的缓存组数与字节预算变化 |

## 对照源码

前文五组借块和回退算例固定在 `vllm@0fc695fc`、`vllm-ascend@db701c1f`、模型配置 `690b7052` 与教程 `0576b647`。以下分开核对历史与现役实现。

- **历史案例基线（`db701c1f` / `0fc695fc`）**：模型配置与双机并行设定见官方文件[S1][S2]；块分配与进度回退见 `KVCacheManager` 与 `Scheduler`[C3]；稀疏 MLA 潜向量、`kpool` 与尾状态见 `indexer_kpool_mla.py`、`glm5_next.py` 与 `indexer_kpool_mla_v1.py`（主缓存写死 `bfloat16`，角色元组须匹配 `("kv", "indexer_state", "indexer")`）[C5][C10]；KDA 递推与短卷积多页状态见 `kimi_kda_state.py` 与 `kimi_kda.py`[C8]；`640` 块长取整与缓存分组见 `patch_mamba_config.py` 与 `patch_kv_cache_utils.py`[C11]。
- **现役实现**：`v0.34.0` 的组布局、物理页对齐、索引精度与逻辑块上限见来源 13–16。`get_glm5_next_pool_bytes_per_block` 单列草稿页开销（来源 17–18）。环形尾状态、准入判断与 MTP 归一化见来源 19–22。草稿组的归类与 MRV2 提交时机见来源 23–24。
- **推导口径与待核项**：`13,056 B/tok`、`85.0 MiB` KDA 补齐页子账（及 `12` 块号 `95.625 MiB` 离散交点）、`52,224 B` 首步写入、`2,051` 单查询读取上限与 `222–224` 块满长占用（完整 decode 上界 `224` 块）均由模型配置与源码公式严格推出[D]（整块计费含大小两类槽位之和，权重 `21 GiB` 为部署预算假设[A]）。待核：历史 `db701c1f` 镜像最终安装的上游提交哈希、线上缓存组启动日志，以及 NPU 硬件实测的逐次 MTP 写入与 KDA 读写带宽轨迹仍待现场采集[I]。
