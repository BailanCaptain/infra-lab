---
id: lora
title: LoRA：低秩更新与多适配器推理
type: feature
legacyAnchors:
  本部署有没有开: 低秩适配怎样改变量化专家的通信路径
  复杂异构实战对照glm-双机-ep16-与量化下的-lora-边界: 低秩适配怎样改变量化专家的通信路径
  一台服务怎么同时挂多个适配器: 同一批里怎样混跑多租户：槽号表、Punica 与昇腾三条快慢路
  显存槽位与冷启动账本为什么没挂适配器也会预占显存: 显存槽位与冷启动预扣为什么没挂适配器也会预占显存
  多模态自动选配与常见误解: 多模态请求的适配器自动选配
  常见误解: 多租户配置与执行边界核对
  生产边界与防坑速查表: 多租户配置与执行边界核对
  启动与调用示例v0300-基线-qwen3-8b: 启动与调用示例v0340-基线-qwen3-8b
summary: >-
  多个业务可以共用一份模型权重。每个业务只在选中的线性层各加一对小矩阵，切换业务时换用对应的矩阵即可。
aliases:
  - LoRA
  - LoRA 适配器
  - LoRA adapter
  - 低秩适配
  - Low-Rank Adaptation
  - Multi-LoRA
  - 多 LoRA
  - 多租户适配器
  - PunicaWrapperNPU
  - punica
  - bgmv
  - sgmv
  - LoRARequest
  - enable-lora
  - lora-modules
  - max_loras
  - max_lora_rank
  - max_cpu_loras
  - fully_sharded_loras
  - adapter_config.json
  - LoRA resolver
  - lora_filesystem_resolver
  - lora_hf_hub_resolver
  - VLLM_LORA_RESOLVER_CACHE_DIR
  - VLLM_LORA_RESOLVER_HF_REPO_LIST
  - default_mm_loras
  - enable-mixed-moe-lora-format
  - is_3d_lora_weight
  - enable-tower-connector-lora
  - lora-target-modules
chapters:
  - '08'
sources:
  - 'https://arxiv.org/abs/2106.09685'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/lora.md#L1-L78'
  - 'vllm@62d4bc3c:docs/features/lora.md#L1-L240'
  - 'vllm@62d4bc3c:vllm/config/lora.py#L25-L152'
  - 'vllm@62d4bc3c:vllm/lora/layers/base_linear.py#L104-L162'
  - 'vllm@62d4bc3c:vllm/lora/model_manager.py#L345-L402'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1128-L1146'
  - 'vllm@62d4bc3c:vllm/lora/worker_manager.py#L245-L307'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/models/serving.py#L303-L366'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/lora/punica_npu.py#L23-L105'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/lora/lora_ops.py#L340-L516'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L437-L447'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/lora/fused_moe.py#L171-L189'
  - 'vllm@62d4bc3c:vllm/lora/layers/custom_layer.py#L27-L40'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/lora/quant_moe.py#L178-L184'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: matmul-and-weights
    kind: builds-on
    note: 先理解线性层输入向量与权重矩阵相乘的维度约定。
  - to: continuous-batching
    kind: builds-on
    note: 挂着不同适配器的请求靠槽号表拼进同一个连续执行批，共享主干大矩阵乘。
  - to: kv-cache-memory-profiling
    kind: builds-on
    note: LoRA 显存槽位在冷启动加载与显存试跑阶段静态预扣，直接压缩后续可用 KV 块数。
  - to: acl-graph
    kind: builds-on
    note: 批次是否带适配器及活跃适配器数参与昇腾图捕获分桶。
  - to: expert-parallel
    kind: builds-on
    note: MoE 模型同时开启 LoRA 与专家并行（EP > 1）时，因融合 MC2 无法插旁路会强制改走 ALLTOALL。
  - to: batch-invariance
    kind: builds-on
    note: 多适配器混批与单槽快路会随批形状切核，做逐位复现验证时须对照批不变边界。
contradicts: []
updated: '2026-12-29'
origin: gap
---

## LoRA 是什么：一份冻结基座，旁挂几十块轻量插件

想象你的团队手里有一套 `Qwen3-8B` 基座模型，客服、法务、代码助手、财务摘要四个部门都想拿它微调成自己的专属版本。如果按传统的**全参数微调**（把整张权重表里的几十亿个数全部改一遍），四个部门就会产出四份完整的几十 GiB 模型文件。线上部署时，你要么买四倍数量的昇腾 NPU 卡把四份权重各自常驻显存，要么忍受冷门业务来一条请求就从硬盘重新倒腾十几 GiB 权重的漫长等待——而且四个部门的请求永远没法拼进同一个批次一起算，显卡算力被拆得支离破碎。

**LoRA（Low-Rank Adaptation，低秩适配）把这件事彻底反过来做：基座模型权重 $W$ 一个数都不动，每个业务在每个目标投影上各加一对很窄的小矩阵 $A$ 和 $B$。** 在每一个被选中的线性层（把输入向量乘上权重表得到输出的基础层，见[矩阵乘法与权重](matmul-and-weights.md)）里，原本只算一条主路，现在变成两条并行路再相加：

- **冻结主路**：输入向量 $x$ 照常乘上基座权重 $W$，所有业务、甚至不挂微调的纯基座请求全部共用这一份大矩阵；
- **低秩旁路**：同一份输入 $x$ 先乘瘦矩阵 $A$，把几千维压窄到只有十几维的窄通道，再乘高矩阵 $B$ 抬回输出宽度，乘一个缩放系数 $s$ 后逐元素加回主路结果。

把它想成一间印刷车间——**搬来四台笨重的铸铁全量印刷机把地面挤爆，还是只摆一台共享黄金母机、旁边立一排随插随换的超薄套色插板**：

```wiki-diagram
file: lora-plate-shared-press-stencils
```

先认清三个反复出现的名词：中间那个极窄的瓶颈宽度叫**秩（rank，$r$）**，工程上常取 `8`、`16`、`32` 或 `64`（切勿与 [MLA](mla.md) 模型结构里的 `kv_lora_rank` 混淆——后者是写死在主干架构里的 KV 低秩压缩维度，与外挂适配器无关）；一次微调在模型几十层被选投影上留下的全部 $(A, B)$ 打包成一个文件夹，叫做一个**适配器（adapter）**（它不是整个模型只有一对小矩阵，而是覆盖 `q/k/v/o` 或 MLP 门控/升降维的多组小矩阵）；加回主路前乘的固定比例叫**缩放系数（scaling，$s$）**。按常见微调框架 PEFT 的约定，标准 LoRA 取 $s = \alpha / r$（开启 `use_rslora` 时取 $s = \alpha / \sqrt{r}$）；为了省掉推理期每步多做一次乘法，vLLM 在加载适配器权重时就直接把 $s$ 乘进 $B$ 矩阵存好，运行期直接按 $s = 1$ 叠加。

## 怎么算：一个输出数是怎么攒出来的

按推理引擎里最常用的行向量写法，设输入宽度为 $d_{\text{in}}$、输出宽度为 $d_{\text{out}}$、秩为 $r$，基座权重 $W$ 形状是 $[d_{\text{out}}, d_{\text{in}}]$，降维矩阵 $A$ 是 $[r, d_{\text{in}}]$，升维矩阵 $B$ 是 $[d_{\text{out}}, r]$，整层前向就是两条路的和：

$$y = x W^\top + s \cdot (x A^\top) B^\top$$

拿一个缩到能心算的示意例子走一遍（数值为示意，计算顺序与线上完全一致）：设 $d_{\text{in}} = 4$、$d_{\text{out}} = 3$、$r = 1$、$s = 1$，输入 $x = [2, 1, 1, 0]$，适配器 $A = [1, 0, -1, 0]$、$B = [1, 2, -1]^\top$，基座 $W$ 的三行分别是 $[1, 0, 1, 0]$、$[1, 1, 1, 0]$、$[2, 1, 0, 0]$。盯住输出向量的第 2 个数怎么攒出来：

1. **基座主路照常算**：$x$ 和 $W$ 的第 2 行逐位相乘再相加，$2\times 1 + 1\times 1 + 1\times 1 + 0\times 0 = 4$（三行算完得 $[3, 4, 5]$）；
2. **旁路先压窄**：$x A^\top = 2\times 1 + 1\times 0 + 1\times(-1) + 0\times 0 = 1$，四个数被压成只有 `1` 维的标量；
3. **旁路再抬回**：这个标量 `1` 乘上 $B$ 的第 2 行权重 `2`，得到增量 `+2`（三行完整更新量是 $[1, 2, -1]$）；
4. **两路逐元素相加**：$4 + 2 = 6$，最终输出 $[4, 6, 4]$。

```wiki-diagram
file: lora
```

看一眼参数量的悬殊比例：全量微调这一层要存 $d_{\text{in}} \times d_{\text{out}}$ 个数，而 LoRA 只需存 $r \times (d_{\text{in}} + d_{\text{out}})$ 个数。小算例里是 `7` 个对 `12` 个，落到真实大模型宽层上差距立刻拉开——单个 `1024 × 1024` 线性层在 $r = 8$ 时只占 `1.6%`；到了 `Qwen3-8B` 隐藏维 `4096 × 4096` 的投影层（例如 `o_proj`），$r = 16$ 的一对 $(A, B)$ 只有 $16 \times (4096 + 4096) = 131{,}072$ 个参数，仅占整张 $4096^2 = 16{,}777{,}216$ 参数基座表的 **$0.78125\%$**（约 `0.78%`）。当然省空间不是免费的：更新量被锁在 $r$ 维窄空间里，表达自由度低于全参数微调；秩开得越大，表达力越强，但每步额外乘法与显存占用也成比例上升。

## 显存槽位与冷启动预扣：为什么没挂适配器也会预占显存？

很多工程师第一次在昇腾上加 `--enable-lora`，还没往服务里发任何 LoRA 请求，就发现冷启动后的可用 **KV cache**（键值缓存）块数凭空少了一截。原因藏在冷启动的两个固定动作里（完整冷启动显存扣减见[显存试跑与 KV 容量预算](kv-cache-memory-profiling.md)）：

1. **装权重阶段就按上限把槽位“盖好房子”**：ModelRunner 加载完基座权重后，会立刻在同一个显存统计块里把每个目标线性层替换成带 LoRA 旁路的包装层，并直接按 **`--max-loras`（同批最大活跃适配器名额，默认 `1`）× `--max-lora-rank`（允许的最大秩，默认 `16`）** 在高带宽显存（HBM）里分配全零张量池。哪怕你实际只挂了 `1` 个秩 `8` 的适配器，甚至启动后一个适配器也没加载，只要配置写了 `--max-loras 8 --max-lora-rank 64`，显存就按 `8 × 64` 整块锁死，多出来的行填着零也照样占地。
2. **显存试跑阶段按满额假批扣激活峰值**：紧接着冷启动执行空载试跑（`profile_run`）时，引擎会刻意激活 `max_loras` 个占位适配器，跑一遍最大预算假前向，把低秩旁路的中间缩窄缓冲（`行数 × max_lora_rank` 的 FP32 临时空间）与峰值激活一并扣除，剩下的 HBM 才会切给 KV cache。

把 `v0.34.0` 主基线的两款标尺模型（BF16 精度，单卡未切分口径下的静态权重槽位估算）列成静态槽位对照表，立刻能看出 Dense 模型与 MoE 模型的显存量级差异：

| 标尺模型与挂接范围（BF16，静态槽位理论推算） | 单槽 `r = 16` 参数量 | 单槽 `r = 16` HBM 占用 | 改配 `--max-loras 8 --max-lora-rank 64`（`32×`） | 工程选型直觉 |
| --- | --- | --- | --- | --- |
| `Qwen3-8B` 单个 `4096 × 4096` 投影（如 `o_proj`） | `131,072`（基座的 `0.78%`） | `256 KiB` | `8.00 MiB` | 单层极轻，主要压力在整网叠加 |
| `Qwen3-8B` 全部 `36` 层 `7` 个线性投影（`q/k/v/o` + `gate/up/down`） | `43.65 M`（对比基座 `8.2B` 仅约 `0.5%`） | **`83.25 MiB`** | **`2.60 GiB`** | 槽位名额和最大秩切忌随手写大 |
| `Qwen3-30B-A3B` 全部 `48` 层注意力 `4` 投影（`h=2048`） | `13.37 M` | **`25.50 MiB`** | **`816 MiB`** | 只微调注意力投影时非常轻量 |
| `Qwen3-30B-A3B` 全部 `48` 层 `128` 专家 MLP（`moe_inter=768`） | `830.47 M` | **`1.55 GiB`**（按 EP/TP 分摊至各卡） | **`49.50 GiB`**（整模总槽位） | 专家数一多，必须按需配合 `--lora-target-modules` 或共享外层布局 |

动手调这三个最核心的容量旋钮前，先把它们的分工分清：
- **`--max-loras`**（默认 `1`）：管**设备 HBM 里同一推理步最多同时活跃几个不同适配器**（并非服务可注册的适配器总数）。它是静态显存倍乘因子，也是调度器的并发准入门槛；名额为 `1` 时，多条请求只要用**同一个**适配器，照样可以合批并行跑。
- **`--max-cpu-loras`**（默认等于 `max_loras`，写得比它小会直接抛 `ValueError`）：管**主机 CPU 内存里最多缓存几份适配器权重**。业务有 50 个租户适配器但单步最多只混跑 4 个时，可以把 `--max-loras 4`、`--max-cpu-loras 32`：热适配器常驻 CPU 内存随时换进 HBM 槽位，超过 32 份就按 **LRU（最近最少使用）** 淘汰最久没用的那份，下次用到再从磁盘读。注意一个细节：加载新适配器时引擎是“先载入新对象、成功后再移除旧对象或淘汰最旧项”，因此加载瞬间主机内存峰值会短暂高出一份适配器体积。
- **`--max-lora-rank`**（上游允许 `1/8/16/32/64/128/256/320/512`，默认 `16`；**昇腾原生核函数仅覆盖 `8/16/32/64`**）：管每个槽位预留的最大秩宽。实际适配器秩小于它时可以兼容加载，但空白行与中间 FP32 缩窄缓冲照常按该配置预配（即便同步调小配置，旁路核函数启动开销仍在，时延也非严格线性减半）；反之超过它则直接拒绝加载。
- **`--fully-sharded-loras`**（默认关闭）：默认张量并行（TP）只切分一半 LoRA 计算；打开后列并行层会再沿 TP 份数切 `A` 的秩维，行并行层再沿 TP 份数切 `B` 的输出维，在长序列、大秩或大 TP 下能分摊显存与计算，但会退出下节提到的昇腾单槽 Triton 融合快路。

想知道你的卡在扣掉多槽位 LoRA 后还剩多少 KV 块与并发余量，可以直接在[推理工作台](#/tools)测算整卡显存水位，并一键检查 `--max-loras`、`--max-lora-rank` 与并行/图模式参数的冲突。

## 同一批里怎样混跑多租户：槽号表、Punica 与昇腾三条快慢路

原论文提到可以把低秩增量 $s B A$ 离线并回基座权重 $W$ 实现零额外开销，但这只适用于全局所有请求都用**同一份**适配器的单租户部署。一旦客服、法务和纯基座三条请求同时到达引擎，同一张合并后的 $W$ 无法同时代表多套微调权重；若 `--max-loras` 至少为 `2`，且序列名额和 token 预算足够，vLLM 可以保留冻结基座，按槽号分别计算增量，让三个请求同批共用基座矩阵 $W$（多请求合批原理见[并发请求](concurrent-requests.md)）。引擎靠一张与当前批 token 行数等长的**槽号表（slot index）**区分谁该加哪块旁路：

- 每个已激活的适配器在 HBM 槽位表里占一个固定下标（如客服占槽 `0`、法务占槽 `1`）；
- 本步前向开始前，引擎为每一行 token 填上对应槽号，**不挂适配器的纯基座行填 `-1`**。例如一批 `4` 行 token 的槽号表是 `[0, 1, 0, -1]`：第 `1`、`3` 行加槽 `0` 的低秩增量，第 `2` 行加槽 `1` 的增量，第 `4` 行由算子按 `-1` 跳过或掩码清零，只保留基座主路——同一个适配器也不要求在批里连成一整段。
- 如果本步已经排满 `--max-loras` 个不同适配器，新来一条需要**另一个**适配器的请求，[调度器](vllm-scheduler.md)会把它暂时放进本步跳过队列，不会堵死队首其他命中已有槽位的请求；底层 Worker 仍保留硬检查，若被绕过超额传入则会直接抛出 `RuntimeError` 或 `No free lora slots`。

上游 vLLM 把这套“按槽号聚集小矩阵、逐行叠加低秩更新”的算子抽象命名为 **Punica**（源自多租户 LoRA 服务论文），昇腾平台通过 `PunicaWrapperNPU` 接管它的乘法入口，底层提供四枚自研 AscendC 核函数（见[算子与核函数](ops-and-kernels.md)），对应两种聚集策略：
- **SGMV（Segmented Gather Matrix-Vector，按段聚集乘）**：把相邻且同槽的行合成一段，整段一起压窄（`sgmv_shrink`）和抬回（`sgmv_expand`）；上游 V1 映射恒定标记 `is_prefill=True`，因此普通线性层在 decode 阶段默认也走 SGMV，相邻同适配器请求会自动并段。
- **BGMV（Batched Gather Matrix-Vector，按行聚集乘）**：不要求相邻分段，每行按各自槽号直接取矩阵压窄（`bgmv_shrink`）和抬回（`bgmv_expand`）；MoE 专家层、分类/输出头（`logits`）以及 Atlas 300I Duo（310P）图捕获场景直接走这一路。

下面这张图把槽号混批几何、昇腾 `PunicaWrapperNPU` 在 `v0.34.0` 上的三条快慢执行路径以及 MoE 专家并行通信锁收在一屏里：

```wiki-diagram
file: lora-fig-punica-paths
```

沿图盯紧三处实战最容易踩中的执行边界：
1. **单槽快路只认配置名额，不认当前批实际个数**：在 Atlas A2/A3 上，必须配置 `--max-loras 1` 且关闭 `--fully-sharded-loras`，才会开启 `lora_linear` 单槽快路（哪怕配置 `--max-loras 4` 时本步恰好只有 `1` 个适配器在跑，也不会进快路）。快路优先尝试 Triton 分块压窄（Split-K，把长输入维拆给更多计算核吃满小批）加融合抬回，要求处于图捕获上下文、连续 BF16 打包权重、`r ∈ {8, 16, 32, 64}` 且总 token 数 $\le 128$（输出宽 $\ge 5120$ 且 $r \ge 16$ 时收紧至 $\le 64$；输出宽 $\ge 8192$ 时 $r \le 16$ 收紧至 $\le 32$、其余 $\le 64$）。不满足 Triton 门槛时，已打包权重退回独立 `matmul`，未打包则回常规 SGMV/BGMV 核。
2. **秩 `≥ 128` 或缺能力位会静默退回纯 PyTorch**：芯片硬件档案未声明 `LORA_CUSTOM_OPS` 或配置 `--max-lora-rank >= 128` 时，`PunicaWrapperNPU` 会直接把 SGMV/BGMV 绑定到上游纯 PyTorch 实现，且**不打印专门的降级告警日志**，线上一旦误配 `128`，吞吐会无声掉档。
3. **ACL Graph（昇腾静态图）按适配器状态分桶**：每步批描述符会记录「本批带不带 LoRA（`has_lora`）」和「活跃适配器数（`num_active_loras`）」。开启图专化后会分别录制纯基座与带适配器两套图；只有进一步打开 `specialize_active_lora`，才会按活跃适配器数的 2 的幂次继续细分录图（昇腾 `GraphParams` 保持单表，不再按 `has_lora` 拆表，图模式原理见[ACL Graph](acl-graph.md)）。若运行期找不到匹配图且不允许退回普通 eager 模式，会直接触发断言报错。

## 低秩适配怎样改变量化专家的通信路径

把 LoRA 挂到 `Qwen3-30B-A3B` 这类 **MoE（混合专家）** 模型上时，难度会陡增一级：每个 token 不仅要查自己挂了哪一个适配器槽号，还要叠加路由器选中的专家编号（见 [MoE](moe.md)），形成“槽号 × 专家”双层索引。在昇腾 `v0.34.0` 上评估 MoE + LoRA，务必先过三道硬检查：

1. **量化与并行支持边界**：`v0.34.0` 官方矩阵支持**非量化**和 **W8A8 动态量化** 搭配张量并行 `AllGather` 或专家并行 `All-to-All` 这四格组合；其他量化方案一律不支持。
2. **`LoRA + EP > 1` 强制改走 `ALLTOALL`，严禁 MC2 与 EPLB**：专家并行（`ep_size > 1`）在小批 decode 平时依赖昇腾融合 **MC2（通信计算融合大核）** 压低跨卡延迟，但 MC2 是整体封装的融合算子，中途无法插入低秩旁路。因此只要同时开了 `--enable-lora` 与 `--enable-expert-parallel` 且 `ep_size > 1`，引擎会在按硬件挑路之前（包括冷启动 `profile_run`）把通信强制切为 **`ALLTOALL`**（仅 `ep_size == 1` 走 `AllGather`），并且直接断言拒绝 `enable_fused_mc2` 与专家负载均衡 **EPLB**（静态、动态 EPLB 均不支持，因为重排或迁移专家会打乱逐专家 LoRA 权重布局）。
3. **MoE 权重 2D / 3D 格式声明错了不会立刻报错**：逐专家分别存各投影权重是 2D 格式（`is_3d_lora_weight: false`），把全部专家堆叠成融合张量是 3D 格式（`is_3d_lora_weight: true`）。打开 `--enable-mixed-moe-lora-format` 后，同一引擎可以混接两类格式，在加载期按声明统一转换；但引擎**盲信你传的布尔标志而不先检验权重文件布局**——一旦标反，加载可能照常成功，却把权重塞进错位缓冲，导致生成乱码。若权重本身是跨专家共享外层的精简布局（`w1/w3` 的 $A$ 与 `w2` 的 $B$ 跨专家共享 1 份），则需启用 `--enable-moe-shared-loras`。

历史双机异构算例 `GLM-5.3-Flash`（`EP16` + `W8A8`）为何默认未开启 LoRA、改道 `ALLTOALL` 的影响以及实测缺口，已独立归档至[GLM-5.3-Flash 分册六：双机 EP16 与量化下的 LoRA 边界](glm-5-3-flash-ascend-runtime.md#双机-ep16-与量化下的-lora-边界)。

量化 MoE 的某个专家并行秩即使没有分到词元，也要参加周围的 All-to-All 通信。它跳过空张量计算，但会记录一个流同步事件，供共享激活分支等待。看性能轨迹时，这种空秩仍有同步记录是正常现象。

## 请求只写适配器名，服务怎样找到权重？

除了启动时用 `--lora-modules` 静态写死、或在隔离可信环境开启 `VLLM_ALLOW_RUNTIME_LORA_UPDATING=True` 后通过 `/v1/load_lora_adapter` / `/v1/unload_lora_adapter` 手动装卸之外，当业务有成百上千个长尾适配器时，还可以在收到请求时由 **LoRA resolver（按名自动查找插件）** 现场定位目录并懒加载（入口位于[API server 的请求检查](api-server-entry.md)）。这三种方式只是**触发加载的入口不同**，装进设备后的槽号表与低秩旁路算子完全一致：

```wiki-diagram
file: lora-resolver-loading
```

自动查找流里有四条极易踩坑的细则：
1. **基座标识必须逐字相等**：以本地插件（`lora_filesystem_resolver`，设 `VLLM_LORA_RESOLVER_CACHE_DIR=/models/lora`）为例，请求指定 `model="task-lora"` 时，插件会读 `/models/lora/task-lora/adapter_config.json`，严格核对 `peft_type=LORA` 且 `base_model_name_or_path` 与服务加载基座的 `ModelConfig.model` 完全一致——它不认对外别名 `--served-model-name`，哪怕两个路径指向同一套权重，字符串不同也直接算不匹配。
2. **区分 `404`（没找到候选）与 `400`（找到但加载失败）**：resolver 只核对配置、不读权重；哪怕目录下缺 `adapter_model.safetensors`（或 `.bin/.pt`），也会先交出候选路径，直到引擎真正读盘校验秩与目标层时才报错。全部插件都未命中返回 `404`；找到候选但引擎全部加载失败返回 `400`。若关闭了模型名校验让未知名字直接透传基座，则根本不会进入 resolver。
3. **同名并发锁与不自动热刷**：同一 API 前端进程用按名字的锁合并并发查找（多 API 进程各自持锁）。一旦登记成功，后续请求直接走快路复用，直接覆写磁盘文件不会刷新正在服务的旧权重，更新必须走显式 `unload` 再 `load`。
4. **Hub 插件仅限测试**：内置 `lora_hf_hub_resolver` 需同时设 `VLLM_LORA_RESOLVER_HF_REPO_LIST` 且在 `VLLM_PLUGINS` 显式列出其入口名（逗号列表不去空白，且**必须保留昇腾平台既有插件入口**，切勿直接覆盖），同时它缓存子目录清单且未向下载调用传固定 revision，官方明确声明不面向生产环境；生产建议先将选定版本拉到受控本地目录。

## 多模态请求的适配器自动选配

对于按媒体类型配对适配器的多模态模型，可用 `--default-mm-loras '{"audio":"/models/audio-adapter"}'` 交给引擎按请求内容自动挑选（显式指定的适配器始终优先）。固定实现规定**每条 prompt 最多自动选 `1` 个适配器**——若一条请求同时带音频和图片且命中两个默认项，引擎不会把两套增量叠加，而是跳过默认选择。此外入口决定匹配规则：离线路径看预处理后真实留下的媒体占位类型；HTTP chat 路径按消息 `content` 的 `type` 取第一个下划线之前的前缀匹配已登记名（因此 `audio_url` 匹配 `audio`，而 `input_audio` 得到 `input`）。同时，给语言主干挂 LoRA 不等于覆盖媒体编码器（`tower`）和投影连接层（`connector`）：后者需显式打开 `--enable-tower-connector-lora` 且要求模型实现对应行数计数接口；仅挂语言主干 LoRA 不影响[多模态特征缓存](multimodal-encoder-cache.md)，若同时打开 `tower/connector` LoRA 则须单独核实缓存键与适配器身份隔离。

## 多租户配置与执行边界核对

上线多 LoRA 服务或排查性能断崖、显存爆仓、MoE 报错前，先按表逐项核对（显存余量与参数冲突均可直接带入[推理工作台](#/tools)复算校验）：

| 触发条件 / 常见现象 | 底层真实机制与风险 | 推荐处理策略 |
| --- | --- | --- |
| 没打算挂适配器却随手开了 `--enable-lora`，或把 `--max-loras` / `--max-lora-rank` 写得过大 | 冷启动加载与 `profile_run` 按上限全额静态预扣 HBM，直接挤掉大量 KV cache 块（如 `Qwen3-8B` `8×64` 预占 `2.60 GiB`） | 不挂适配器别开总开关；多租户长尾靠调大 `--max-cpu-loras` 缓存，HBM 名额按单步真实并发种数紧配 |
| `--max-lora-rank` 配成 `128` 及以上 | `PunicaWrapperNPU` 静默退回上游纯 PyTorch 实现且无告警日志，吞吐断崖下降 | 昇腾生产将 `--max-lora-rank` 锁定在 `8/16/32/64` 原生核函数覆盖档位 |
| 配了 `--max-loras 4` 却期待只有 1 个请求时命中单槽 Triton 快路 | 单槽快路在初始化期按配置 `max_loras == 1` 且未开 `fully_sharded_loras` 锁死，与当前批实时个数无关 | 单适配器极致延迟场景专设 `--max-loras 1` 并保持 BF16 打包；大秩/长序列大 TP 再评估 `--fully-sharded-loras` |
| MoE 模型同时开 LoRA 与 `EP > 1` / `enable_fused_mc2` / `enable_eplb` | `EP > 1` 强制改走 `ALLTOALL` 绕开 MC2；Fused MC2 与 EPLB（含静态模式）直接触发断言报错 | 保持非量化或 W8A8 动态量化，关闭 `enable_fused_mc2` 与 `--enable-eplb`，评估 `ALLTOALL` 跨卡带宽开销 |
| 开启 `--enable-mixed-moe-lora-format` 后输出乱码却没报错 | 引擎完全信任 `is_3d_lora_weight` 布尔值，不校验文件布局，标反会写错缓冲 | 逐专家 key 填 `false`，融合堆叠 key（如 `experts.gate_up_proj`）填 `true`，上线前用固定提示词核对输出 |
| 直接覆写磁盘上的适配器文件或用 `VLLM_PLUGINS` 只写 Hub resolver | 前端已登记名不再重扫磁盘；`VLLM_PLUGINS` 白名单会抹掉昇腾平台默认插件 | 更新权重走 `/v1/unload_lora_adapter` 再 `/v1/load_lora_adapter`；设 `VLLM_PLUGINS` 时必须保留昇腾平台既有入口 |
| 压测时发现超额适配器请求时延飙升但没报错 | 调度器将超出 `--max-loras` 的新适配器请求放入跳过队列排队；若设 `--max-cpu-loras < --max-loras` 则启动直接抛 `ValueError` | 按真实并发活跃租户数调大 `--max-loras` 并使 `--max-cpu-loras >= --max-loras` |

加载前先确认模型实现 `SupportsLoRA`，并避开 MegaMoE 后端。分类头有 FP32 的完整线性层路径，需另核对 `max_lora_cls_labels`。特殊投影还要检查 `custom_layer.py` 中的模型适配层，如 DeepSeek V4 的分组输出投影。包装器表 `_LORA_WRAPPERS` 使用 `WeakValueDictionary`，实例释放后再用旧句柄会抛 `RuntimeError`。比较编译缓存时，`compile_factors()` 不计 `max_cpu_loras`、`default_mm_loras` 和 `specialize_active_lora`。

## 对照源码

### 启动与调用示例（`v0.34.0` 基线 `Qwen3-8B`）

`--lora-modules` 里的 `name` 是客户端请求时填在 `model` 字段里的名字；`base_model_name` 只用于 `/v1/models` 展示归属关系，不作为客户端选名也不替代权重兼容校验（下方为配置形式示例，未在实机运行）[S4][S5]：

```bash
vllm serve Qwen/Qwen3-8B \
  --enable-lora --max-loras 1 --max-lora-rank 16 \
  --lora-modules '{"name":"task-lora","path":"/models/task-lora","base_model_name":"Qwen/Qwen3-8B"}'
```

请求 `/v1/chat/completions` 时，`model` 填 `task-lora` 叠加该适配器，填基座服务名则仅走基座主路：

```json
{"model":"task-lora","messages":[{"role":"user","content":"用一句话解释 LoRA。"}],"max_tokens":64,"temperature":0}
```

### 核心实现与证据索引

- **原理解析与模型标尺**：低秩分解原论文见 Hu et al. [S1]；正文 `Qwen3-8B`（`36` 层、`h=4096`、`inter=12288`）与 `Qwen3-30B-A3B`（`48` 层、`h=2048`、`128` 专家、`moe_inter=768`）配置与静态槽位显存推算分别基于两份官方 `config.json` [S2][S3] 与静态公式推导 [D]。
- **配置项与冷启动预分配**：`LoRAConfig` 默认值（`max_loras=1`、`max_lora_rank=16`、`max_cpu_loras` 校验、多模态与 MoE 开关）定义在 `vllm/config/lora.py` [C6]；线性层按 `(max_loras, max_lora_rank)` 静态预分配 HBM 及 `fully_sharded_loras` 切分见 `vllm/lora/layers/base_linear.py` [C7]。
- **槽位激活、调度闸门与 LRU 缓存**：适配器槽位分配与 `No free lora slots` 检查见 `vllm/lora/model_manager.py` [C8]；调度器按 `max_loras` 跳过超额请求见 `vllm/v1/core/sched/scheduler.py` [C9]；主机 CPU 侧 `LRUCacheWorkerLoRAManager` 先加载后淘汰机制见 `vllm/lora/worker_manager.py` [C10]；前端同名并发锁与 Resolver `404/400` 分流见 `vllm/entrypoints/openai/models/serving.py` [C11]。
- **昇腾核函数分派与 MoE 通信锁**：`vllm_ascend/lora/punica_npu.py` 实现 `HardwareCapability.LORA_CUSTOM_OPS` 与 `max_lora_rank >= 128` 静默退 PyTorch、单槽掩码及 310P `_use_sgmv()` 切 BGMV [C12]；`vllm_ascend/lora/lora_ops.py` 实现 `_try_lora_linear_triton` 分块压/融合抬门槛与 `lora_linear` 自定义算子 [C13]；`vllm_ascend/ascend_forward_context.py` 在 `LoRA + EP > 1` 时强制切换 `MoECommType.ALLTOALL` [C14]。模型专用层和量化空秩的同步事件见 [C16][C17]。
- **待核边界**：`Qwen3-8B` 与 `Qwen3-30B-A3B` 挂接多槽位 LoRA 在 Atlas A2/A3 上的单槽 Triton vs SGMV/BGMV 实测时延曲线，以及 `ALLTOALL` 替代 `MC2` 后的实机吞吐折损，尚缺本仓库同口径实测数据 [I]。
