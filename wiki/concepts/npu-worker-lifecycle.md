---
id: npu-worker-lifecycle
title: NPUWorker 启动：一张卡按什么顺序准备好接请求
type: feature
legacyAnchors:
  ①-构造函数-__init__进程内打补丁注算子与卡型门禁: 拆解-v0300-冷启动六步权重分形转换与-7-类预热
  ②-init_device逻辑卡号偏移建组前快照与-npumodelrunner: 拆解-v0300-冷启动六步权重分形转换与-7-类预热
  ③-load_model分片读盘nd--nz-分形后处理与读取量算账: ③-权重分形转换与读盘量
  ③-权重分形后处理与读取量算账: ③-权重分形转换与读盘量
  常见误解: 为什么两张卡最终使用相同的块数
  生产边界与防坑速查表: 按冷启动阶段定位故障
  ④-determine_available_memory-与-enginecore-全局最小块对齐: 拆解-v0300-冷启动六步权重分形转换与-7-类预热
  ⑤-initialize_from_config一次切出物理缓存池清零元数据置池外: 拆解-v0300-冷启动六步权重分形转换与-7-类预热
  ⑥-compile_or_warm_up_model7-类预热机制与-aclgraph-录图收尾: ⑥-7-类预热机制与-acl-graph-录图收尾
  ⑥-7-类预热机制与-aclgraph-录图收尾: ⑥-7-类预热机制与-acl-graph-录图收尾
  硬件变体与跨架构边界npuworker310-与双机全案对照: 冷启动步骤在不同硬件与混合状态模型中怎样变化
  怎么开: 可复制的启动配方与冷启动日志核验
origin: gap
summary: >-
  拆解每张昇腾 NPU 上 NPUWorker 的六步冷启动流水线、两道跨卡栅栏、模型四要素解析、ND→FRACTAL_NZ 重排与 7 类预热、Sleep 唤醒守卫，并对照 910B3 真机耗时与录图 OOM 实测。
aliases:
  - NPUWorker
  - WorkerBase
  - Worker 生命周期
  - worker 启动
  - 启动时序
  - Worker 启动顺序
  - init_device
  - load_model
  - initialize_from_config
  - compile_or_warm_up_model
  - 六步启动
  - load_format
  - load-format
  - '--load-format'
  - 权重加载格式
  - safetensors_load_strategy
  - '--safetensors-load-strategy'
  - trust_remote_code
  - '--trust-remote-code'
  - 模型解析
  - hf_overrides
  - model_impl
  - tokenizer_revision
  - code_revision
chapters:
  - '07'
order: 110
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L123-L325'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L391-L665'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L854-L992'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1185-L1305'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device_allocator/camem.py#L151-L226'
  - 'vllm-ascend@c09d3e20:vllm_ascend/_310p/worker_310p.py#L34-L208'
  - 'vllm-ascend@c09d3e20:vllm_ascend/model_executor/warmup/kernel_warmup.py#L1-L53'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L369-L434'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L254-L384'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/Qwen3-Dense.md#L230-L355'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/Qwen3-30B-A3B.md#L235-L285'
  - 'vllm@62d4bc3c:docs/configuration/model_resolution.md#L1-L23'
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L873
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L952-L1030
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1392-L1506
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1558-L1760
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: hardware-devices
    kind: builds-on
    note: 先明确物理板卡、A3 双裸片与软件可见 NPU 的对应关系，才能看懂单卡 Worker 绑卡与 SoC 校验
  - to: memory-hierarchy-and-data-movement
    kind: builds-on
    note: 第③步权重冷启动涉及本地 SSD → 主机页缓存 / 锁页内存 → PCIe DMA → HBM 逐级搬运
  - to: cann-hccl
    kind: builds-on
    note: 第②步建立 TP/PP/DP/EP 通信域依赖 HCCL 与底层 CANN 运行时
  - to: engine-processes
    kind: builds-on
    note: Worker 是否作为独立子进程派生、每个 EngineCore 管几个 Worker，由执行器决定
  - to: platform-plugin-registration
    kind: builds-on
    note: Worker 子进程初始化先加载通用插件注册模型与加载器，再进入设备准备
  - to: npu-platform
    kind: builds-on
    note: NPUPlatform 按硬件画像选出 NPUWorker 或 NPUWorker310 并提前改写块长与图配置
  - to: ascend-patch-system
    kind: builds-on
    note: 第①步构造函数在当前进程内打 worker 层补丁，生效范围受进程边界约束
  - to: ascend-config-system
    kind: builds-on
    note: 第①步在 Worker 进程内独立初始化 AscendConfig 缓存，后续加载与预热直接消费它
  - to: vllm-platform-interface
    kind: builds-on
    note: 上游执行器通过平台契约查询 worker_cls，才定位到昇腾侧的 NPUWorker 或 NPUWorker310
  - to: kv-cache-spec
    kind: builds-on
    note: 第④步上报状态规格、第⑤步分配物理缓存张量时，每层每页的字节与形状由规格决定
contradicts: []
updated: '2026-12-06'
rawSources:
  - >-
    raw/sha256-2591dc384678a937fe68a029644482014f40962be3f0c3e3f16bc30685fc3704.md
  - >-
    raw/sha256-ce73fe4f9a70a8b33634bccdddc0b84b99c25b5c54958d90f8c18d317dea45da.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

执行 `vllm serve` 后，直到终端出现 `Application startup complete.`，服务才准备好接收请求。如果日志停在这里之前，怎样分辨它还在等其他卡加入通信组、试跑前向计算，还是录制静态图？

在这段冷启动窗口里，[Ascend 配置系统](ascend-config-system.md)已经定下参数单，[Patch 机制](ascend-patch-system.md)也接管了上游入口，平台类 [NPUPlatform](npu-platform.md) 会为每一张软件可见的昇腾 NPU 拉起一位驻场执行管家 **`NPUWorker`**（推理卡 `Atlas 300I DUO / 200I Pro` 对应专属子类 `NPUWorker310`；完整启动环境配置见[容器镜像、核心环境变量与 vllm serve](ascend-env-and-serve.md)）。下面基于全站默认的 `vLLM Ascend v0.30.0` 基线，结合 `Ascend 910B3` 上 `Qwen3-8B`、`Qwen3-30B-A3B` 与 `Qwen3-0.6B` 的真机实测，按真实执行顺序拆清一张卡从空进程到正式接客的全过程。

## 一张卡上的 Worker，启动时按什么顺序做准备？

先认清全程登场的四个角色：

- **KV cache（键值缓存）**：把对话里算过的历史键值向量存进显存，避免生成每个新字时把前文重算一遍（见 [KV cache](kv-cache.md)）。
- **通信组（HCCL 域）**：多卡协同推理时，约定哪几张卡通过昇腾集合通信库 **HCCL** 互相收发张量（见[通信基础](collective-communication.md)与 [CANN 与 HCCL](cann-hccl.md)）。
- **录图（ACL Graph）**：把单步神经网络前向的算子序列提前录成静态图，线上逐词生成（decode）遇到匹配批大小直接重放，省去 CPU 逐个派发算子的开销（见[图执行](graph-mode-layer.md)与 [ACL Graph](acl-graph.md)）。
- **EngineCore（引擎核心）**：总控调度进程，负责统一收发请求、汇总各卡可用显存、拍板全局 KV 块数并维护逻辑块号表。

每张 NPU 上的 `NPUWorker` 都沿着同一条不可颠倒的六步流水线前进：**① 进程内打补丁、注算子、立配置 → ② 绑卡拍显存快照、跨卡建通信组 → ③ 读盘装权重并做分形重排 → ④ 拿假数据试跑摸清显存峰值并上报预算 → ⑤ 按统一块数一次性切出物理 KV 缓存池 → ⑥ 跑预热并录制 ACL Graph 静态图**。

```wiki-diagram
file: worker-lifecycle
```

看这张双驱动泳道图能抓住两条主脉：前半程 ①–③ 由每个 Worker 子进程包装器 `WorkerProc` 在本地顺次跑完；后半程 ④–⑥ 改由 `EngineCore` 跨卡广播统一指挥。中间横着**两道必须全组齐步走的跨卡栅栏**：

- **栅栏 1（第②步 HCCL 通信组握手）**：多卡建通信域必须等组内每一张卡都报到才能完成握手。只要有一张卡慢起、网络不通或进程卡死，同组其余卡就会全员停在这一步干等。
- **栅栏 2（第④步与第⑤步之间 `EngineCore` 全局木桶对齐）**：每张卡试跑完后，各自上报每层缓存规格和可用字节预算。接下来 `EngineCore` 按三步收口：① 先预留 `1` 块空块余量，校验当前显存至少装得下 `1` 条满长（`max_model_len`）请求；② 按整份预算算出每张卡能切出的块数 $n_r$，**取全组最小值** $\min_r(n_r)$ 作为统一块数，将富余卡多出的空间按比例缩回，再广播下发给每张卡在第⑤步切**物理缓存池**；③ 六步收尾后，`EngineCore` 在调度器侧建起唯一的**逻辑块号池**（`BlockPool`），弹出 0 号永久空块（`null_block`）。同一 **tensor parallel（TP，将单层矩阵切到多卡并行计算）** 组内各卡布局完全一致；**pipeline parallel（PP，按层段接力）** 各段层结构不同时，允许各段单块字节数不同。

Worker 是逻辑角色而非死板的进程数：单卡（`uni` 执行器）默认与 `EngineCore` 同进程运行，多卡（`mp` 多进程执行器）则是每张 NPU 独占一个子进程（见[执行器与进程边界](engine-processes.md#executor-决定-worker-是不是独立进程)）。六步走完后，线上每一步怎样由 `EngineCore` 派活给运行器 [ModelRunner](npu-model-runner.md)，见[请求调用链](request-call-chain.md)。

## 为什么顺序一步都不能换？冷启动耗时花在哪？

vLLM V1 的物理 KV 缓存池像盖楼前一次性浇筑的承重地基——启动时切多大就定死多大，运行期不会动态扩容。前一步的产物正是后一步的硬入参，所以六步顺序一步都不能颠倒。下图左侧标出刚性产物链，右侧用时间轴对比默认串行、读盘期开启后台预热重叠，以及 [RFork](rfork.md)（跨实例直接借用显存权重的热启动）三条路径：

```wiki-diagram
file: worker-life-fig-dependency-chain
```

把任意相邻两步对调，代码都会立刻报错：

| 假设把这两步对调 | 现实里为什么绝对走不通 |
| --- | --- |
| **先建 `ModelRunner`，再做第②步选卡（`init_device`）** | `NPUModelRunner` 构造时就要绑定具体卡号 `self.device` 并查询硬件能力，选卡前设备句柄还不存在 |
| **先装权重，再做第①步打补丁注算子** | 构造模型层依赖已注册的昇腾自定义算子和本进程 `AscendConfig` 缓存，缺了它们模型连空壳都建不起来（见[进程与补丁](engine-processes.md#补丁和配置为什么要每个进程各做一遍)） |
| **先切物理 KV 池，再跑第④步 `determine_available_memory`** | 物理池能切多少块，取决于第③步实测权重体积与第④步最大批试跑（`profile_run()`）峰值扣减后的剩余字节，没试跑根本无从定价 |
| **先录图（`capture_model`），再装权重或建 KV 池** | 录图必须真实跑通一遍前向——没权重算不出数，没物理 KV 池无处写缓存；且录图吃的是 KV 预算之外的余量，只能切完池后再录 |

冷启动动辄几十秒到两分钟，本质上是**把首条请求会卡顿的重活全部搬到启动期一次性结清**：第③步从磁盘搬运几十 GiB 的 `safetensors` 权重进高带宽显存（HBM，物理链路见[存储层级与数据搬运](memory-hierarchy-and-data-movement.md)），并按需将矩阵重排为贴合昇腾矩阵计算核的分形排布 **`FRACTAL_NZ`**；第④步用最大批假输入真跑一次前向兼完成 `torch.compile` 首次编译；第⑥步把各档批大小的静态执行图提前录完。只要批量上限、图模式、并行切分或量化方案改了任意一项，这套预算和静态图就得重新跑一遍（第④步七级显存扣减见 [KV cache 显存预算](kv-cache-memory-profiling.md)，运行期借块还块见 [KV 块分配](vllm-kv-block-allocation.md)）。

## 装权重之前，怎样知道要构造哪一种模型？

模型目录里并排躺着三类文件：结构说明书（`config.json`）、数值权重（`*.safetensors`）和分词词典（`tokenizer.json` 等）。指向一个本地目录或仓库并不意味着一切自动对齐——背后藏着**四项彼此独立的选择**。结构配置往往在派生 Worker 前就已读完，Worker 到第③步只按敲定的配置类与模型类搭网络空壳、往里灌权重；分词器则只留在前端 `API Server` 进程负责文本与整数编号互转，不会复制到每张 NPU 上：

```wiki-diagram
file: model-resolution-flow
```

对照上图，四项选择各自把一道关：

| 选择维度 | 看什么做决定 | 选对这一项后，还差什么才能跑通 |
| --- | --- | --- |
| **1. 配置类** | 读 `config.json` 里的 `model_type` 查内置登记类或 `AutoConfig`（本地直读，远端按 `revision` 先查缓存再访 Hub） | 只拿到层数、隐藏维、头数等图纸参数，还没建网络层，也没读一个字节权重 |
| **2. 执行实现类** | 读 `architectures` 查运行时 `ModelRegistry`（受 `--model-impl` 的 `auto` / `vllm` / `transformers` 与昇腾插件注册表共同决定） | 目标 Python 类能导入，且底层算子支持当前昇腾卡型与并行配置 |
| **3. 权重读取路径** | 加载器按模型来源、`revision` 与 `--load-format` 筛选分片文件，再按 `--safetensors-load-strategy` 决定读盘策略 | 文件中的张量名、形状与量化精度必须和模型加载器严丝合缝，再做布局后处理 |
| **4. 分词器（tokenizer）** | 独立的 `--tokenizer`、`--tokenizer-revision` 与 `--tokenizer-mode`（缺省跟随模型目录与修订） | 切出的 token 编号、特殊符号与聊天模板必须和训练词向量表的行号完全对齐 |

围绕这四项解析与读盘策略，有四条硬边界最容易踩坑：

- **覆盖架构名不会自动重排权重**：若魔改仓库漏写 `architectures`，可用 `--hf-overrides` 指定等价实现（如对 GPT-2 同构的 `Cerebras-GPT` 传入 `{"architectures": ["GPT2LMHeadModel"]}`）。但该参数只改变实例化哪段代码，绝不会改造不兼容的权重矩阵；覆盖 `model_type` 还会直接改变第一步选用的配置类。另外，`--hf-config-path` 仅替换配置来源不改主权重，`--config-format` 仅探测 HF/Mistral 配置且独立于 `--load-format`，`--code-revision` 也不能替代 `--trust-remote-code`。
- **单换分词器不会重排词向量表**：假设训练时“猫”对应 `embed_tokens` 第 `7` 行，若强行换成一个把“猫”编成 `12` 的分词器，哪怕两张词表总行数相同、启动零报错，推理查到的也是错误的第 `12` 行向量（详见 [token 与词向量](token.md)）。
- **`--model-impl auto` 的回退门槛很窄**：`auto` 优先命中原生注册表（含 `vllm-ascend` 注册的昇腾模型类）；只有原架构未登记且通过兼容检查时，才尝试回退到 `Transformers` 后端。一旦原生类已选中却在加载或算子阶段报错，`auto` 不会自动换后端兜底。
- **加载格式与读盘策略存在明确互斥**：`--load-format` 默认 `auto` 按 `consolidated*.safetensors` → `*.safetensors` → `*.bin` 顺序探测（若目录内存在 `consolidated*.safetensors`，会路由至 Mistral 加载路径并查 `consolidated.safetensors.index.json`；索引文件缺失时将退回文件通配符扫描且不做缺片校验），显式传 `safetensors` 时禁止回落 `pt`。内置注册表涵盖常规（`auto`/`hf`/`safetensors`/`pt`/`mistral`）、加速变体（`npcache`/`fastsafetensors`/`instanttensor`，其中 `instanttensor` 仅限 CUDA）、专用/缓存（`tensorizer`/`sharded_state`/`runai_streamer*`/`modelexpress`/`ipc_cache`）与占位（`dummy`）；昇腾扩展加载器（如 [RFork](rfork-startup.md) 与 [NetLoader](netloader-guide.md)）经插件 `register_model_loader` 注册。`--safetensors-load-strategy` 缺省在网络/并行文件系统（NFS/Lustre）且整包不超主机可用内存 `90%` 时自动预读，否则走 `mmap`；若同时通过 `--model-loader-extra-config` 开启 `enable_multithread_load: true`，加载策略只能省略或设 `lazy`，混配 `prefetch`、`eager` 或 `torchao` 会直接报错。

## 拆解 v0.30.0 冷启动六步、权重分形转换与 7 类预热

把多进程执行器（`mp`）下每一步的驱动方、核心动作与验收日志排成一张全景表（单卡 `uni` 只是把这六步放进 `EngineCore` 同进程内顺次调用）：

| 阶段 | 驱动方与方法 | 核心动作 | 关键产物与日志里程碑 |
| --- | --- | --- | --- |
| **① 构造与补丁** | `WorkerProc` → `__init__` | 打 worker 层补丁、注册融合与昇腾自定义算子（A2/A3 另载加速库 ATB 扩展）、建本进程 `AscendConfig` 并校验安装包芯片代号（SoC）；若同开 `npugraph_ex` 与 `static_kernel`，另挂 `SIGTERM`/`SIGINT` 退出清理钩子 | 补丁与配置就绪；装错芯片包抛 `RuntimeError`，`COMPILE_CUSTOM_KERNELS=False` 打告警 |
| **② 绑卡与建组** | `WorkerProc` → `init_device` | 计算本卡逻辑序号并绑卡清缓存，**建组前**拍显存快照验空闲 $\ge M_{\text{total}} \times u$（默认 $u=0.92$）；用 `"hccl"` 建 TP/PP/DP/EP/PCP/DCP/MC2 通信域，注线性注意力算子（FLA）、初始化工作区管理器并建模型运行器（MRV1 或 MRV2） | 设备句柄、通信组与运行器就绪；空闲不足当场抛 `ValueError` |
| **③ 读盘与分形** | `WorkerProc` → `load_model` | 在显存计量上下文内建空参、分片读入 `safetensors` 并调用 `process_weights_after_loading` 完成 `ND → FRACTAL_NZ` 重排；若配了在线权重同步另建 `WeightTransferEngine` | 常驻权重与 `model_memory_usage`；日志打印 `Checkpoint size:` 与加载耗时（MRV1 报 `GB`，MRV2 报 `GiB`） |
| **④ 试跑与对齐** | `EngineCore` → `determine_available_memory` | 按需套用启动计划，上报缓存规格并跑最大批 `profile_run()` 摸清图捕获前激活峰值（手传 `--kv-cache-memory-bytes` 仍照跑以完成首次编译）；`EngineCore` 预扣 `1` 空块验 `max_model_len`，再按整预算取全组最小块数 | `Available KV cache memory: ... GiB` 与全组对齐的 `KVCacheConfig` |
| **⑤ 切物理池** | `EngineCore` → `initialize_from_config` | 按需登记 `"dspark"` + SFA 草稿层名并初始化 KV 传输连接器，按统一配置一次性切出本卡物理 KV 张量池，随后在睡眠池外建立回收块清零元数据 | 物理 KV 张量池就位（逻辑 `BlockPool` 与 0 号空块随后在 `EngineCore` 调度侧建立） |
| **⑥ 预热与录图** | `EngineCore` → `compile_or_warm_up_model` | 按开关与硬件能力跑预热，非 Eager 下调 `capture_model()` 分桶录图；完整量测路径打印 `Actual usage:` 四项明细与 `150 MiB` 安全余量建议并按需落盘启动计划，最后跑 ATB 收尾预热、CPU 绑核并重置随机种子 | `Graph capturing finished`、`Actual usage:` 与 `init engine ... took` |

贯穿这六步，有四条底层的工程机制直接决定排障成败：

- **显存快照为什么必须拍在建 HCCL 通信组之前（第②步）？** 通信组握手后会立刻在每张卡上划走几百 MiB 的 HCCL 通信缓冲。快照拍在建组前，这笔通信缓冲才能如实落进第④步的 `non_torch_increase`，避免漏算或重复扣减。另外，单机多 DP 下按本机序号偏移 `local_rank` 仅在非 Ray、非 `external_launcher` 且未预分配设备列表 `assigned_physical_gpu_ids` 时触发，并校验逻辑卡号与 `local_world_size` 不越界；`EngineCore` 间的 CPU 控制组由引擎侧单独建立（见 [Data Parallel](data-parallel.md)）。
- **全局木桶收口公式（第④步）**：`EngineCore` 收到每张卡可切出的块数 $n_r$ 后取最小值 $N_{\text{blocks}} = \min_r(n_r)$，将富余卡同步收缩到 $N_{\text{blocks}} \times B_r$（$B_r$ 为该卡单块字节数，PP 不同层段可不同）；单池均质且无额外多组缩放时为：

$$N_{\text{blocks}} = \min_{r}\,\bigl\lfloor M_{\text{KV}}^{(r)} / B_r \bigr\rfloor$$

- **Sleep / Wake-up 生命周期与 CaMemAllocator 池边界（第③⑤步与运行期）**：开启 `--enable-sleep-mode` 时，第③步把权重放进 `CaMemAllocator(tag="weights")`（单进程限单实例），第⑤步把物理 KV 池放进 `tag="kv_cache"`。注意 CaMemAllocator 初始化会硬断言 `PYTORCH_NPU_ALLOC_CONF` 不含 `expandable_segments:True`——单独传 `--enable-sleep-mode` 只会跳过框架自动注入，若用户外部导出了该变量，第③步就会直接抛 `AssertionError`（仅 `rl_config.enabled: true` 会自动剥离它）。回收块清零元数据 `_init_kv_zero_meta` 则故意放在睡眠池外，确保唤醒后结构指针不丢；在 `v0.30.0` 下，启用 MRV2，或 MRV1 叠加 Mamba 线性层与 `eagle3` 多步投机（`num_speculative_tokens > 1`）时均会建立它。休眠时，**`sleep(level=1)` 与 `sleep(level=2)` 都会解除映射并释放 `weights` 与 `kv_cache` 两个池的 NPU 物理 HBM**，仅将 `sleep_persistent` 与池外元数据留在卡上；二者差别在于主机备份策略：`level=1` 通过 `offload_tags=("weights",)` 把权重备份到主机锁页内存并直接丢弃 `kv_cache`，而 `level=2` 仅把 `model.named_buffers()` 拷贝到主机内存，同时丢弃权重与缓存池且不做全量权重备份。唤醒时还要盯紧一条反直觉守卫：**`v0.30.0` 的 `wake_up()` 只要检测到 `weight_nz_mode != 0` 就会抛 `ValueError: FRACTAL_NZ mode is enabled`**——哪怕运行默认不转 NZ 的纯 BF16 模型，也必须显式设 `weight_nz_mode: 0` 或启用 `rl_config.enabled: true`；同时开启睡眠模式会触发 [RFork](rfork.md) 安全守卫回退常规加载。`v0.34.0` 起已细化为仅在含权重的唤醒或丢弃时检验 NZ，纯 KV 唤醒不再报错（详见 [Sleep Mode](sleep-mode.md)）。
- **MRV1 → MRV2 与基类演进**：`v0.30.0` 仍默认走一代运行器 MRV1（`VLLM_USE_V2_MODEL_RUNNER=1` 显式切 MRV2）；`v0.32.0rc` 起默认切至 MRV2 并用声明式 `JitWarmupRegistry` 替代 `early_kernel_warmup.py`；`v0.34.0` 与 `main` 物理移除 MRV1，并将 `NPUWorker` 基类由 `WorkerBase` 重构为继承上游 `GPUWorker`（完整四版本锚点与行号见文末版本切片）。

### ③ 权重分形转换与读盘量

权重从硬盘搬上 NPU 后，并不会总是维持原始多维数组排布（`ND`）直接计算——昇腾矩阵计算核（Cube）更偏好将矩阵切成固定大小的分形砖块 **`FRACTAL_NZ`** 存放（见[张量存储布局](tensor-layout.md)）。加载收尾时，`maybe_trans_nz`（底层调用 `torch_npu.npu_format_cast`）负责格式重排，由 `--additional-config` 中的 `weight_nz_mode` 控制范围（`FP32` 与 `meta` 张量永不转换，`310P` 由硬件画像 FORCE_NZ 强制全转）：

- **`1`（`v0.30.0` 默认）**：仅转换 8 位整型（`INT8`）等量化权重，`BF16` 与 `FP16` 浮点权重保持 `ND`；
- **`0`（关闭）**：完全不转 `NZ`（配置 `rl_config.enabled: true` 时自动覆写为 `0`）；
- **`2`（全转）**：连 `BF16` / `FP16` 浮点权重也一并重排为 `NZ`（`Qwen3-30B-A3B` 官方教程显式传入 `{"weight_nz_mode": 2}`）。

估算多卡读盘量时，必须把**逻辑扫描量**与**物理磁盘 I/O**区分开。默认关闭专家文件过滤（`enable_ep_weight_filter=False`）时，每张卡都会把整组主权重分片扫一遍、只留本卡那份。同一套主权重被扫描 $k$ 遍，逻辑扫描量为 $V_{\text{scan}} = k \times S_{\text{ckpt}}$；挂独立草稿包时单卡逻辑扫描量为 $S_{\text{main}} + S_{\text{draft}}$。但在同一台宿主机上，首张卡读过的分片会留在操作系统的**页缓存（Page Cache）**里，同机其余卡后续读取大多命中主机内存，不会反复冲刷物理 SSD（详见[宿主机内存底座与静态大页](host-memory-and-hugepages.md)）。

下面对照本站两把标准标尺的单卡与四卡权重占用（其中 `Qwen3-30B-A3B` 另注 `W8A8` 教学示意数与 910B3 `BF16` 实测数的口径差异；走热启动 [RFork](rfork.md) 虽省掉读盘，但 `W8A8` 在请求租约前仍须在本地空参上补完 `NZ` 后处理）：

| 标准标尺部署 | 模型参数与并行切分 | 整包文件量 $S_{\text{ckpt}}$ | 单卡驻留 $M_{\text{weights}}$ | 读盘与后处理关键特征 |
| --- | --- | --- | --- | --- |
| **`Qwen3-8B` 单卡（`BF16`）** | `8.2B` 总参，`TP1` 整份驻留 | 约 `15.3 GiB`（910B3 实测 `15.29 GiB`） | `15.29 GiB`（实测） | 默认 `weight_nz_mode=1` 下 `BF16` 保持 `ND`；设 `2` 才触发 `FRACTAL_NZ` 重排峰值 |
| **`Qwen3-30B-A3B` 四卡（`W8A8` 示意）** | `30.532B` 总参（`128` 路由专家），`TP4 + EP4`（每卡 `32` 专家） | 约 `30.0 GiB`（纯 1B 基尺 `28.44 GiB`） | 约 `7.8 GiB`/卡（纯均分基尺 `7.11 GiB`） | 含未量化浮点层与 `FP32` 缩放系数；`W8A8` 默认转 `NZ`，叠独立草稿包另扫 $S_{\text{draft}}$ |
| **`Qwen3-30B-A3B` 四卡 / 八卡（`BF16` 实测）** | `TP4+EP4` vs `DP2+TP4+EP8` | `910B3` 真机 `BF16` 全量权重 | `14.27 GiB` → `7.52 GiB`/卡 | 扩至 `EP8` 后路由专家权重精确减半，单卡可用 KV 池由 `38.73` 增至 `45.21 GiB` |

### ⑥ 7 类预热机制与 ACL Graph 录图收尾

物理 KV 池切好以后，引擎进入最后一站：把算子编译、格式转换惰性初始化与静态图全部做完，确保第一条真实用户请求进来就能跑出稳态低延迟（底层异步下发流水与分配器见[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。把第③步读盘期可选开启的后台重叠线程也算在内，`v0.30.0` 冷启动链路共提供 **7 类按条件触发的预热机制**：

| 预热类别 | 触发位置与开关 | 干什么活与硬件门禁 |
| --- | --- | --- |
| **1. 早期 NZ 分形转换预热** | 第③步 `load_model` 开头；`enable_early_nz_warmup`（默认 `False`） | 后台线程构造 `256×256` `int8` 临时张量跑一次 `maybe_trans_nz` 并同步，把首次格式转换惰性开销藏进读盘期；返回前有限超时等待（超时只打告警） |
| **2. 编译区间尺寸假前向** | 第⑥步开头；读取 `compile_sizes` 与 `compile_ranges` | 非 Eager 下剔除 `cudagraph_capture_sizes` 已覆盖档位、补齐区间右端点，从大到小跑 `_dummy_run(size)`；`enforce_eager` 下仅跑显式 `compile_sizes` |
| **3. Triton 拒绝采样预热** | 第⑥步 `kernel_warmup`（开 `enable_early_kernel_warmup` 可提前至第③步后台线程） | `HAS_TRITON` 为真时预编译 `rejection_sampler_triton_warmup`（`310P` 无 Triton 跳过整组 4 项） |
| **4. Triton 采样惩罚项预热** | 第⑥步 `kernel_warmup`（支持第③步后台线程重叠） | `HAS_TRITON` 为真时预编译 `penalties_triton_warmup`，防止带频率惩罚的首条请求卡顿 |
| **5. Triton RMSNorm 预热** | 第⑥步 `kernel_warmup`（支持第③步后台线程重叠） | `HAS_TRITON` 为真时预编译 `triton_rms_warmup` 归一化算子 |
| **6. Triton Indexer 预热** | 仅在第⑥步常规 `kernel_warmup` 执行（不在第③步早期线程名单内） | `HAS_TRITON` 为真时预编译稀疏注意力索引器 `indexer_triton_warmup` |
| **7. ATB 矩阵乘收尾预热** | 第⑥步录图之后；硬件具备 `ATB_WARMUP` 能力位时自动执行 | 跑一次极小尺寸 `torch_npu._npu_matmul_add_fp32`，避免首条真实请求写缓存（`ReshapeAndCache`）时延抖动；`NPUWorker310` 覆写为空操作跳过 |

前 6 类预热跑完后，只要未开 `--enforce-eager` 且 `cudagraph_mode != NONE`，Worker 便调用 `model_runner.capture_model()` 逐档录制静态图。**录图吃的是切完 KV 池后剩余的预算外余量**（自动比例路径下即 $(1 - u) \times M_{\text{total}}$ 扣除建池前残留占用）。随后在完整量测路径打印 `Actual usage:` 四项实测值，并扣减 `150 MiB` 安全余量给出替换建议值（注意日志文案打印为 `--kv-cache-memory=...`，实际 CLI 参数名为 `--kv-cache-memory-bytes`），同时按需落盘启动计划。收尾三步依次为：执行 `_warm_up_atb()`、做 CPU 亲和绑核（`enable_cpu_binding` 默认 `True`；开启 `engram_config.cpu_offload` 时关闭跨 NUMA 迁页，见 [CPU 绑核](cpu-binding.md)）并调用 `set_random_seed` 重置随机状态。

### Ascend 910B3 真机冷启动耗时、录图显存与 Sleep 唤醒实测

在单卡与八卡 `Ascend 910B3`（进程可见总显存 `60.96 GiB`，完整档案见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）上，冷启动每一段究竟花多少秒、录图到底吃多少显存，都可以直接对账：

| 底层冷启动微基准与热唤醒对照（`910B3` · `v0.30.0`） | 实测耗时 / 显存 | 工程根因与调优启发 |
| --- | --- | --- |
| **8 进程并发 Python 导入（无 `.pyc` → 预编译 `.pyc`）** | `24.311 s` → **`12.598 s`** | 提前生成 `.pyc` 字节码直接省掉 **`11.713 s`** 多进程并发解析源码开销 |
| **`set_device` + 首次 vs 二次 `npu_format_cast(NZ)`** | `1.9103 s` + **`7.1618 s`** vs **`0.0007 s`** | 首次 `FRACTAL_NZ` 触发一次性惰性初始化（源码注释经验约 `15–19 s`），后续每次仅 `0.7 ms` |
| **单卡 `Qwen3-8B` 细分项（`u=0.80`，`8K`）** | 读盘 `2.29 s`（`load_model` `5.09 s`）、4 项 Triton **`0.094 s`**、`torch.compile` **`46.25 s`** | 4 项 Triton 预热耗时极短（其中 `penalties` 占 `0.093 s`），真正的大头是 `torch.compile` 与录图（该组 `init engine` `71.20 s`、录图 `19 s` / `2.37 GiB`） |
| **完整冷启动 vs Sleep 唤醒（`Qwen3-8B`，`weight_nz_mode=0`）** | 冷启 **`95.83 s`** vs Level-1 唤醒 **`2.482 s`**（快 **`38.61×`**） | Level-1 休眠 `8.07 s`（板级 HBM 从 `55,740 MB` 降至 `6,211 MB`，较空载 `3,453 MB` 净留 `2.693 GiB`），唤醒后生成结果逐字一致；Level-2 休眠 `4.334 s` |

再把不同模型、并行拓扑与显存水位下的第④步试跑和第⑥步录图数据并排摆开（`Qwen3-8B` 为 `BF16`、`u=0.85`、`32K`；`Qwen3-30B-A3B` 为 `BF16`、`u=0.88`、`32K`；`Qwen3-0.6B` 为 `BF16`、`4K`）：

| 模型与并行拓扑（`910B3` 真机） | 单卡权重 | 第④步 `Memory profiling` | 单卡可用 KV | 第⑥步录图耗时 | 第⑥步录图显存 | `EngineCore` `init engine`（含编译） |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `Qwen3-8B` · `TP=1`（`u=0.85`） | `15.29 GiB` | `49.13 s` | `36.29 GiB` | **`28 s`** | **`2.59 GiB`** | — |
| `Qwen3-8B` · `TP=2`（`u=0.85`） | `7.66 GiB` | `58.95~58.97 s` | `43.52 GiB` | **`40 s`** | **`2.93 GiB`** | `115.24 s`（编译 `45.71 s`） |
| `Qwen3-8B` · `TP=4`（`u=0.85`） | `3.84 GiB` | `55.59~56.60 s` | `47.35 GiB` | **`40 s`** | **`3.10 GiB`** | `102.43 s`（编译 `44.61 s`） |
| `Qwen3-8B` · `TP=8`（`u=0.85`） | `1.94 GiB` | `60.97~61.60 s` | `49.27 GiB` | **`43 s`** | **`3.21 GiB`** | `111.20 s`（编译 `46.70 s`） |
| `Qwen3-30B-A3B` · `TP=4+EP=4`（`u=0.88`） | `14.27 GiB` | — | `38.73 GiB` | **`67 s`** | **`2.30 GiB`** | `146.49 s`（编译 `62.90 s`） |
| `Qwen3-30B-A3B` · `DP=2+TP=4+EP=8`（`u=0.88`） | `7.52 GiB` | — | `45.21 GiB` | **`83 s`** | **`2.64 GiB`** | `150.99~151.62 s`（编译 `56.95~59.66 s`） |
| `Qwen3-0.6B` · `TP=1`（`u=0.90`） | `1.14 GiB` | 通过 | `53.47 GiB` | **捕获期 OOM** | 需 `1.98 GiB`（仅剩 `1.71 GiB`） | 在 `FULL` Decode `1/35` 处失败 |
| `Qwen3-0.6B` · `TP=1`（`u=0.82` 对照） | `1.14 GiB` | 通过 | `48.59 GiB` | **`21 s`** | **`3.90 GiB`** | 录图成功 |

对比两组测量结果，可以看出两个容易忽略的变化。

1. **纯 `BF16` 模型别盲目打开 `enable_early_nz_warmup`**：该开关会在后台线程用 `256×256` `int8` 张量强行触发一次 `maybe_trans_nz` 惰性初始化。但标准 `BF16` 模型在默认 `weight_nz_mode=1` 下压根不转 `NZ`，打开只会白白耗掉后台设备初始化与资源争用；它只适合 `W8A8` 量化或显式设 `weight_nz_mode=2` 等确实触发 `NZ` 转换的部署。
2. **加 TP 不会缩小录图显存，小模型拉高 `u` 照样在录图期 OOM**：`Qwen3-8B` 从 `TP=1` 扩到 `TP=8`，单卡 KV 池从 `36.29 GiB` 膨胀到 `49.27 GiB`，录图占用反而从 `2.59 GiB` 一路涨到 **`3.21 GiB`**（耗时从 `28 s` 升至 `43 s`）；`Qwen3-30B-A3B` 扩到 `DP2+TP4+EP8` 后录图同样从 `2.30 GiB / 67 s` 升至 `2.64 GiB / 83 s`。原因在于切完更大的本地 KV 池后，`FULL` 图捕获中的融合注意力算子工作区随之变大，而小模型 `Qwen3-0.6B` 权重仅 `1.14 GiB`、把 `53.47 GiB` 几乎全切给了 KV 池，导致 `u=0.90` 时预算外只剩 `1.71 GiB`、连 `1.98 GiB` 捕获申请都接不住，降到 `u=0.82`（实际录图占 `3.90 GiB`）才稳稳过关。

## 冷启动步骤在不同硬件与混合状态模型中怎样变化

无论切换哪一代昇腾硬件还是跨机复杂混合架构，六步先后骨架都保持不变，只在关键节点替换内部实现。先看 `Atlas 300I DUO / 200I Pro` 专属子类 **`NPUWorker310`** 的五处定制：

| 受影响步骤 | `NPUWorker310` 专属行为 | 使用者必须遵守的边界 |
| --- | --- | --- |
| **② 选卡与运行器** | 共享主机内存（Root Complex，简称 RC）模式改用宿主机可用内存估算空间；设 `jit_compile=False` 并建 `NPUModelRunner310` / `NPUModelRunner310V2` | 与 A2/A3 的纯独立 HBM 查询路径不同 |
| **③ 权重与精度** | 硬件画像设 FORCE_NZ，强制把二维及以上支持矩阵转 `FRACTAL_NZ` | 不支持 `BF16`，浮点模型必须显式传 `--dtype float16` |
| **④ 显存折半** | RC 模式按 `(requested_memory - (vm.total - vm.available)) // 2`、独立卡按扣减 `non_kv` 与释放差额后 `// 2` 折半，打印 `(halved for workspace)`；兼容的 Mamba 多组复用共享槽位不额外缩放 | 强制给算子工作区留出一半空间，可用 KV 块数减半 |
| **⑥ 预热与图限制** | 无 Triton 编译器且不支持 `npugraph_ex`；`kernel_warmup` 直接跳过 | 必须保持 `enable_npugraph_ex: false` |
| **⑥ ATB 预热** | `_warm_up_atb` 覆写为空操作并打印跳过日志（叠加能力位门禁双重兜底） | 自动跳过收尾矩阵乘预热 |

如果是同时带有稀疏多头潜在注意力（MLA）、线性注意力（KDA）与多词预测（MTP）草稿头的跨机混合模型（例如历史双机 16 卡 `GLM-5.3-Flash` 的两遍逻辑遍历、128 + 8192 双档试跑与主草分治录图），完整冷启动实录已集中归档于 [GLM-5.3-Flash 分册六：冷启动接线、Patch 与三项显存扣减](glm-5-3-flash-ascend-runtime.md#冷启动插件接线关键-patch-与三项显存扣减) 及 [双机启动时发生了什么](glm-5-3-flash-two-node.md#启动时发生了什么)。

## 可复制的启动配方与冷启动日志核验

冷启动六步没有总开关，每次拉起服务都会按序走完。下面给出两套可直接复制运行的 `v0.30.0` 启动命令（每栏仅一条 `vllm serve`，无行尾干扰注释）与一条里程碑日志核验命令。

**配方 A：Atlas A2/A3 四卡 `Qwen3-30B-A3B-W8A8`（加载期后台预热重叠 + 完整解码录图）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --served-model-name qwen3-30b-a3b \
    --tensor-parallel-size 4 \
    --enable-expert-parallel \
    --quantization ascend \
    --load-format auto \
    --safetensors-load-strategy prefetch \
    --gpu-memory-utilization 0.88 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --additional-config '{"weight_nz_mode":2,"ascend_warmup_config":{"enable_early_nz_warmup":true,"enable_early_kernel_warmup":true}}'
```

- **为什么这样配**：该部署包含量化权重并设 `weight_nz_mode: 2`，打开 `enable_early_nz_warmup` 与 `enable_early_kernel_warmup` 可把首次 `FRACTAL_NZ` 懒初始化和前 3 项 Triton 核编译藏进读盘窗口；`u=0.88` 为切完 KV 后的录图留足约 `7.3 GiB` 预算外空间；`--safetensors-load-strategy prefetch` 预热主机页缓存（注意不要与 `enable_multithread_load: true` 同开）。

**配方 B：单卡 `Qwen3-8B` 启用 Sleep Mode（避开 `expandable_segments` 与 NZ 唤醒报错）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export VLLM_SERVER_DEV_MODE=1
export VLLM_LOGGING_LEVEL=INFO
unset PYTORCH_NPU_ALLOC_CONF
vllm serve /path/to/Qwen3-8B \
    --served-model-name qwen3-8b \
    --tensor-parallel-size 1 \
    --max-model-len 8192 \
    --gpu-memory-utilization 0.80 \
    --enable-sleep-mode \
    --additional-config '{"weight_nz_mode":0}'
```

- **为什么这样配**：CaMemAllocator 与 `expandable_segments:True` 不兼容，外部导出该选项会在第③步 `load_model` 直接触发 `AssertionError`，因此必须先 `unset PYTORCH_NPU_ALLOC_CONF`；`VLLM_SERVER_DEV_MODE=1` 用于挂载 `/sleep` 与 `/wake_up` 管理路由；在 `v0.30.0` 下，即使运行默认不转 NZ 的 `BF16` 模型也必须显式配置 `"weight_nz_mode": 0`（或开启 `rl_config.enabled: true`），否则调用 `wake_up()` 会触发 `FRACTAL_NZ mode is enabled` 异常；`u=0.80` 对应 910B3 实测验证过的稳态水位。

**配方 C：按冷启动顺序抽取四道日志里程碑**

```bash
grep -E "Checkpoint size:|Loading model weights took|Model loading took|Available KV cache memory:|Triton kernel warmup|Graph capturing finished|Actual usage:|init engine" serve.log
```

## 为什么两张卡最终使用相同的块数

假设两张卡分别能容纳 100 块和 80 块。请求在两张卡上同步推进，`EngineCore` 取全组的 `min_num_blocks`，两张卡各用 80 块。排查容量偏低时，先找出可用块数最少的卡。下图从第②步开始，只画涉及设备和显存的五步。

```wiki-diagram
file: worker-life-fig-myths
```

从图中区分三个容易混淆的启动结果。

- `--load-format dummy` 只加载随机占位权重，可以量测显存或压测，无法检验真实文件、张量名或精度。实际加载时，`FRACTAL_NZ` 重排还可能产生转换峰值。
- 手工指定 `--kv-cache-memory-bytes` 仍须运行 `profile_run()` 完成首次编译。若数值超过空闲容量，第⑤步分配就会失败。自动规划也须给第⑥步录图留出预算外空间。
- `FULL_DECODE_ONLY` 只回放纯解码步。混入预填或 DP 副本无法匹配时，整步退回逐算子执行（见 [ACL Graph](acl-graph.md)）。开启 `--enable-sleep-mode` 时，第③步权重与第⑤步缓存就已进入 CaMemAllocator 专用池。`v0.30.0` 下要关闭 `weight_nz_mode` 才能正常唤醒。

## 按冷启动阶段定位故障

| 危害等级与症状 | 真实根因与边界条件（`v0.30.0` 主基线） | 首查证据与处置方式 |
| --- | --- | --- |
| **静默低效：纯 `BF16` 开 `enable_early_nz_warmup` 启动未提速** | 默认 `weight_nz_mode=1` 下 `BF16` 不转 `NZ`，后台线程白建 `256×256` `int8` 张量触发一次无收益惰性初始化 | 纯浮点模型保持 `enable_early_nz_warmup: false`；仅 `W8A8` 或 `weight_nz_mode=2` 时开启 |
| **启动/唤醒炸雷：Sleep Mode 第③步报 `Expandable segments` 断言，或 `wake_up()` 抛 `FRACTAL_NZ mode is enabled`** | CaMemAllocator 拒绝 `PYTORCH_NPU_ALLOC_CONF` 含 `expandable_segments:True`（单开 `--enable-sleep-mode` 不自动清除用户外部导出值）；`v0.30.0` 只要 `weight_nz_mode != 0` 即在 `wake_up()` 抛 `ValueError`（即便是纯 `BF16`）；同时开 Sleep 会令 RFork 安全守卫回退常规加载 | 启动前 `unset PYTORCH_NPU_ALLOC_CONF`、配 `VLLM_SERVER_DEV_MODE=1` 与 `"weight_nz_mode": 0`（或启用 `rl_config.enabled: true`）；`v0.34.0+` 纯 KV 唤醒不再报错 |
| **第①步启动拦截：抛 `RuntimeError` 或报未编自定义核告警** | `vllm-ascend` 安装包编译芯片代号（SoC）与真机不匹配，或 `COMPILE_CUSTOM_KERNELS=False` | 核对镜像芯片型号（910B/A3/310P）与 `check_ascend_device_type()` 报错，确保自定义算子核已编译 |
| **第②步卡死或拦截：HCCL 干等、空闲不足或 `local_rank` 越界** | 卡死多因某张卡掉队导致栅栏 1 握手阻塞；`Free memory ... less than desired` 为同卡杂进程吃走超过 $1 - u$ 显存；另需核对多 DP 逻辑序号不超可见卡数 | 查 `npu-smi info` 清杂进程，核对 `ASCEND_RT_VISIBLE_DEVICES`、预分配设备列表与多卡网络连通 |
| **第③步启动拦截：架构、加载格式或多线程策略报错** | 缺 `architectures` 或错用未注册 `--load-format`；开启 `enable_multithread_load: true` 时仅允许省略策略或 `lazy`，配 `prefetch`/`eager`/`torchao` 直接报错 | 核对 `config.json`、`--load-format` 与 `--safetensors-load-strategy`；容器用 `prefetch` 同步核查 cgroup 内存上限 |
| **第④步启动拦截：报 `Error in memory profiling`** | 同卡其他进程在试跑窗口内释放了显存，导致试跑后空闲显存反大于等于启动快照，触发严格递减断言 | 独占设备或错峰拉起，详见[空闲显存变多为何失败](kv-cache-memory-profiling.md#空闲显存变多为什么量测反而失败) |
| **第⑥步录图拦截：`capture_model()` OOM 或单档算子异常** | 预算外 $1 - u$ 余量不足承接静态图工作区（如 910B3 `Qwen3-0.6B` `u=0.90` 在 `FULL` `1/35` 处 OOM），或某档图捕获算子报错 | 先临时加 `--enforce-eager` 隔离算子问题；确认余量不足则调低 `--gpu-memory-utilization`（如 `0.82~0.88`）或收窄 `cudagraph_capture_sizes` |
| **跨版本升级踩坑：升至 `v0.32.0rc / v0.34.0 / main` 找不到旧模块** | `v0.32.0rc+` 以 `JitWarmupRegistry` 替代并移除 `early_kernel_warmup.py`，`nz_warmup` 迁入 MRV2；`v0.34.0+` 移除 MRV1 且 `NPUWorker` 改继承 `GPUWorker` | 核对文末四版本矩阵，迁移至声明式 JIT 预热与 MRV2 路径 |

## 对照源码

### 源码位置

跨 `v0.30.0` / `v0.32.0rc` / `v0.34.0` / `main` 四版本的方法行号、基类切换（`WorkerBase → GPUWorker`）、`JitWarmupRegistry` 重构与 `wake_up` 守卫演进见上方版本切片；本页主基线（`v0.30.0`：`vllm@ced6857a` + `vllm-ascend@c09d3e20`）的源码与证据索引如下：

- **① 构造、`sleep`/`wake_up` 与退出清理**：`vllm_ascend/worker/worker.py#L123-L325` 含 `__init__`（补丁、算子、SoC 校验、`SIGTERM`/`SIGINT` 卸载静态核）、`sleep(level=1/2)`、`wake_up()` 的 `weight_nz_mode` 守卫与 `_check_nz_disabled()` [C1]。
- **② 选卡建组与 ④ 显存试跑**：`worker.py#L391-L665` 含 `_init_device`（DP `local_rank` 偏移、建组前快照、空闲校验）、`init_device`（FLA 注册、工作区与 MRV1/MRV2 构造）与 `determine_available_memory`（启动计划、`kv_cache_memory_bytes` 仍跑 `profile_run()` 与严格递减断言）[C2]。
- **③ 装权重与 ⑥ 预热录图**：`worker.py#L854-L992` 含 `load_model`（`CaMemAllocator(tag="weights")` 与 `WeightTransferEngine`）、`compile_or_warm_up_model`（尺寸假前向、`kernel_warmup`、`capture_model`、`Actual usage:` + `150 MiB` 建议、CPU 绑核与随机种子重置）及 `_warm_up_atb` [C3]。
- **⑤ 切物理池、通信域与睡眠分配器**：`worker.py#L1185-L1305` 含 `initialize_from_config`（`"dspark"` 草稿层登记、`tag="kv_cache"` 切池与池外 `_init_kv_zero_meta`）及 `_init_worker_distributed_environment` [C4]；`vllm_ascend/device_allocator/camem.py#L151-L226` 含 `expandable_segments:True` 断言，以及 `sleep()` 对非 `sleep_persistent` 池全量解除 HBM 映射并按 `offload_tags` 决定主机备份的实现 [C5]。
- **硬件变体、预热、分形转换与上游木桶对齐**：`NPUWorker310` 定制见 `vllm_ascend/_310p/worker_310p.py#L34-L208` [C6]；4 项 Triton 核预热入口见 `kernel_warmup.py#L1-L53` [C7]；`maybe_trans_nz` 与 `weight_nz_mode` 策略见 `utils.py#L369-L434` [C8]；`EngineCore._initialize_kv_caches` 跨卡广播与全局最小块数收口见 `vllm/v1/engine/core.py#L254-L384` [C9]。
- **官方文档与 `910B3` 真机实证**：`Qwen3-Dense` [S10]、`Qwen3-30B-A3B` [S11] 与上游模型解析指南 [S12]；`910B3` 上 `Qwen3-8B` `TP=1..8` 试跑与录图账本 [M13]、`Qwen3-30B-A3B` `TP4+EP4 / DP2+TP4+EP8` 账本 [M14]、冷启动 vs Sleep 唤醒（`95.83 s` vs `2.482 s`）、`.pyc` / `npu_format_cast(NZ)` 微基准及 `Qwen3-0.6B` `u=0.90` 录图 OOM 对照 [M15]，以及单卡 `load_model 5.09 s` / `Triton 0.094 s` / `wake_up ValueError` 完整日志标本 [M16]。
- **推导、假设与待核边界**：全局木桶收口公式 $N_{\text{blocks}} = \min_r \lfloor M_{\text{KV}}^{(r)} / B_r \rfloor$ 由上游整除对齐逻辑推出 [D]；标尺表中 `Qwen3-30B-A3B` `W8A8` 的 `30.0 GiB / 7.8 GiB` 与源码注释 `15–19 s` 属静态推导/经验标注口径 [A]；不同部署下 `Compile and warming up model for size` 的实际触发档位及非 EPLB 场景中 `enable_ep_weight_filter` 的开启收益须结合目标环境实测日志核实 [I]。
