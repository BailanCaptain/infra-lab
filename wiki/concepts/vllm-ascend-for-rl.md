---
id: vllm-ascend-for-rl
title: vLLM-Ascend for RL：生成样本后，怎样安全换上新权重
type: feature
legacyAnchors:
  生产边界与防坑速查表: 换权重后如何检查训练和推理是否一致
  glm-双机的一条请求会走进-rl-更新吗: 复杂拓扑与量化模型接入前要核对哪些条件
  复杂异构与多机边界对照glm-双机接入-rl-rollout-的四道关卡: 复杂拓扑与量化模型接入前要核对哪些条件
  为什么训推一致和批不变要分开选择: 为什么采样概率会和训练侧对不上分清训推一致与批不变
summary: >-
  在线强化学习（verl / MindSpeed-RL / OpenRLHF）每隔几分钟就要在昇腾 NPU 上交替执行样本生成与梯度更新。本页讲清为什么不能靠重启服务换权重，拆解休眠让显存、权重重分片同步（npu_ipc / hccl）、统一 rl_config 护栏、训练信号返回，以及训推概率漂移的根因与排障入口。
aliases:
  - RL
  - Reinforcement Learning
  - 强化学习
  - RLHF
  - GRPO
  - PPO
  - VERL
  - MindSpeed-RL
  - OpenRLHF
  - rollout
  - rl_config
  - 权重同步
  - 训推协同
  - npu_ipc
  - sparse_hccl
  - Router Replay
  - R3
  - Trace Replay
  - tokens-only
chapters:
  - '08'
order: 60
sources:
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/rl.md#L1-L198'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/rl.md#L199-L367'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/configuration/additional_config.md#L236-L299'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/batch_invariance.md#L1-L59'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L363-L395'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L247-L368'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/weight_transfer/__init__.py#L24-L40'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/weight_transfer/hccl_engine.py#L105-L215'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/weight_transfer/npu_ipc_engine.py#L153-L295'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L246-L256'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1445-L1505'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1638-L1648'
  - 'vllm@ced6857a:vllm/entrypoints/serve/dev/rlhf/api_router.py#L29-L80'
  - 'vllm@ced6857a:vllm/entrypoints/scale_out/factories.py#L65-L94'
  - 'vllm@ced6857a:vllm/config/model.py#L270-L280'
  - 'vllm@65ada0c4:docs/training/async_rl.md#L24-L36'
  - 'vllm@65ada0c4:docs/training/async_rl.md#L71-L91'
  - 'vllm-ascend@d9945916:docs/source/user_guide/feature_guide/rl.md#L92-L100'
  - 'vllm-ascend@d9945916:vllm_ascend/worker/worker.py#L471-L487'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: request-journey
    kind: builds-on
    note: 样本生成仍走常规推理主线；本页补齐两轮生成之间暂停、换权重与恢复的协作闭环
  - to: batch-invariance
    kind: builds-on
    note: 需要消除不同批大小引发的数值漂移时，继续核对批不变的算子编译与调度约束
  - to: attention-backend-family
    kind: builds-on
    note: 训推注意力一致选项走 FA3 适配层，适用模型与 MLA/SFA 拒绝条件见该页
  - to: expert-parallel
    kind: builds-on
    note: 先理解混合专家路由与跨卡分发，再看 Router Replay 返回的专家选择数组含义
  - to: ascend-runtime-and-tuning
    kind: builds-on
    note: 核对物理卡可见性映射与 NPU 分配器环境变量，避免同卡休眠与可扩展段冲突
  - to: cluster-serving
    kind: builds-on
    note: 对照在线服务停流摘流与开发控制端点安全边界
contradicts: []
updated: '2026-12-03'
origin: gap
---

在线强化学习（RL）的一轮生成结束后，训练端用反馈更新参数。下一轮采样前，推理端必须换到同一版权重。每更新一次就重新启动所有推理进程，会增加多少等待？

## 为什么 RL 后训练每隔几分钟就要「停生成、换权重」？

把在线强化学习想象成一位反复刷数学题的学生：一轮循环只有四步——推理引擎拿着当前版本的模型参数（权重），一口气给几百道题写出解答；判题器或奖励模型给每份解答打分；训练框架（如 `verl`、`MindSpeed-RL`、`OpenRLHF`）按 **PPO**（Proximal Policy Optimization，配合独立价值网络限制每步更新幅度）或 **GRPO**（Group Relative Policy Optimization，同一道题并行采样一组回答做组内相对打分，省去价值网络）算法算出梯度、把模型参数往前推进一步；紧接着，推理引擎必须立刻换上这版新参数，去答下一批题。

```wiki-diagram
file: vllm-ascend-for-rl-cycle
```

问题立刻来了：**每隔几分钟参数就会更新一次，能不能每轮把推理服务关掉、重新加载磁盘上的新权重再启动？** 在昇腾集群上，这几乎会把训练拖垮——每次冷启动都要重新拉起多卡进程、重新建立 **HCCL**（Huawei Collective Communication Library，昇腾卡间集合通信库）通信域、把几十 GB 权重从磁盘搬进显存，还要重新录制 **ACLGraph**（昇腾静态计算图，把一串算子下发录成整图回放以省去主机 CPU 逐条派发开销），光等重启就要花掉几分钟，算力全白白空转。

因此，`vllm-ascend` 选择让推理进程常驻、免去反复重建 HCCL 与 ACLGraph 的代价，只做两件配合工作：
1. **在采样生成期**：每条回答依然沿着常规推理主线走完[请求全景七站](request-overview.md)中的调度、前向计算、采样与返回环节，顺带把训练算法需要的精确词元编号（token ID）、对数概率以及可选的专家路由记录一并交回训练端。
2. **在两轮生成之间**：训练端算出新权重后，先把推理端切入“安全换装窗口”——停掉在途生成（若训练和推理共用同一张物理卡，还让推理端先休眠把显存腾给训练），等所有推理卡把新权重装齐并同步收尾，再恢复下一轮采样。

**为什么换权重时绝不能一边生成一边替换？** 因为模型权重有几十上百层，网络或进程间搬运只能逐层或分批写入显存，不可能在同一个时钟周期瞬间全部翻新。如果换完前几层就放行请求，同一条回答就会前半段读旧权重、后半段读新权重，甚至在一次前向里混用不同步的半成品层，算出来的样本与对数概率在数学上完全失效。

为此，推理端提供了 **3 种暂停方式**（经 `POST /pause?mode=...` 触发）：
- **`abort`（默认，立即中止）**：当场砍掉所有正在生成的请求并腾空调度队列，切换最快，代价是丢弃尚未写完的那批半截样本。
- **`wait`（等待排空）**：不再接收新题，耐心地等已经在跑的请求自然写完最后一个词再暂停；代价是得等最慢那条长尾回答收尾。
- **`keep`（原地冻结）**：把正在生成的请求和它已算好的 **KV cache**（键值缓存，模型为历史词元保存的注意力中间结果）原地冻在队列里，等恢复后接着往下写。**如果暂停期间换了新权重，千万别选 `keep`**——在 `v0.30.0` 中，接口里已弃用的 `clear_cache` 参数对 `keep` 实际不生效，旧缓存会被原样保留，恢复后模型会拿着旧权重算出的 KV 缓存去接新权重生成的后半句；即便在 `v0.34.0+` / `main` 等后续版本中 `keep` 默认清空并重算缓存，同一条轨迹的前半段词元仍由旧权重采样产出，依然会把两版策略缝进同一条样本。

把三个容易混淆的生命周期动作放在一张表里区分：

| 协作动作 | 实际改变了什么 | 它不会替你做什么 |
| --- | --- | --- |
| `pause` / `resume`（暂停与恢复） | 拦住请求调度，隔离换权重边界 | 不负责传权重；暂停本身也不会释放全部显存 |
| `sleep` / `wake_up`（休眠与唤醒） | 释放或重建推理端的 NPU 显存分配 | 二级休眠丢弃权重后，唤醒时必须先装入新权重再放流量 |
| `weight transfer`（权重传输） | 把训练端新参数逐层装进推理模型 | 必须由外层框架先协调暂停、全部装完后再恢复 |

## 异步 RL 下的版本错位账：`W0 → W1` 策略版本与 KV 缓存一致性

在同步 RL 里，一轮 rollout 全部写完才更新权重；但在长思维链与 Agentic 多步交互场景下，等待整批最长尾样本收尾会让训练卡长时间空转，因此越来越多框架切入**异步 RL（Async RL）**：推理引擎持续流式产出样本，训练端凑够一批就更新策略 $W_0 \to W_1$ 并把新权重推回推理端。这时必须把**策略版本（policy version）**与 **KV cache 版本**画在同一条时间线上对账：

| 时刻与动作 | 策略权重版本 | 显存中 KV cache 归属 | 样本与重要性采样比值 $\rho_t$ 状态 |
| --- | --- | --- | --- |
| `t = 0`：请求写完前 `512` 词 | $W_0$ | $K(W_0),\; V(W_0)$ | 正常记录 $\log \pi_{W_0}$ |
| `t = 1`：训练端推进到 $W_1$ 触发换权 | 切换窗口 | 按暂停模式分流 | 禁止边算边换权重 |
| 分支 A：`mode=wait` 排空或 `mode=abort` 中止 + 清缓存 | 切换后全为 $W_1$ | 新前缀均由 $W_1$ 重算 | **单条轨迹版本严格单一**（旧样本标 $W_0$、新样本标 $W_1$） |
| 分支 B（错误）：`mode=keep` 冻结并续写第 `513..1024` 词 | 前向已切 $W_1$ | 若保留旧缓存（`clear_cache=False`），前 `512` 词仍是 $K(W_0), V(W_0)$ | **策略撕裂与缓存污染**：单条轨迹混拼两版策略；保留旧 KV 时更产生 $Q(W_1)\cdot K(W_0)$ 混合态 |

为什么分支 B 会把 PPO / GRPO 训崩？看重要性采样比值的定义：

$$\rho_t = \frac{\pi_{W_{\text{train}}}(a_t \mid s_t)}{\pi_{\text{rollout}}(a_t \mid s_t)}$$

就算在 `v0.34.0+` / `main` 等新版本上游中，将 `keep` 设为默认清空旧缓存（`clear_cache=True`）并对前 `512` 词用 $W_1$ 重算 KV，同一条轨迹的前半段词元依然是由 $W_0$ 采样出来的；而在 `v0.30.0`（`clear_cache` 对 `keep` 不生效）或显式以 `clear_cache=False` 原地保留旧 KV 时，后半句更会拿新查询 $Q(W_1)$ 去读取旧权重算出的 $K(W_0), V(W_0)$，此时分母 $\pi_{\text{rollout}}$ 实际由不可复现的混合态分布产出，后续训练框架无论标成 $W_0$ 还是 $W_1$ 重算前向，都会引入系统性 off-policy 偏差。

因此异步 RL 的工程铁律只有一条：**允许集群中不同轨迹各自携带不同策略版本（由训练端按版本滞后步数做 off-policy 修正或丢弃过老样本），但绝不允许同一条轨迹跨版本混用旧 KV 与新权重。** 换权窗口内须采用 `wait` 或 `abort`（若需在途长样本换权后续算，必须连同已生成前缀重新用 $W_1$ 做一次 prefill），并在装载 $W_1$ 后同步清空前缀缓存，防止新请求误命中 $W_0$ 遗留的自动前缀块。

## 显存怎么腾、权重怎么重分片：同卡轮占、跨卡常驻与 `rl_config` 护栏

训练端与推理端不仅经常占着不同的并行切法，还会争抢同一批昇腾 NPU 显存。训练框架通常用 **FSDP**（Fully Sharded Data Parallel，把模型参数、梯度和优化器状态全部分片摊到各卡）或 **Megatron**（按训练需求组合张量并行 TP、流水线并行 PP 与专家并行 EP）来存放权重；而推理端 `vllm-ascend` 则按低时延生成需求切分自己的 `TP / EP` 分片。要把训练端刚更新好的参数无缝塞进推理端，同时又不销毁已经建好的 HCCL 通信域和已录好的 ACLGraph，关键在于把**权重重分片（resharding）**与**物理卡拓扑**解耦：训练端按标准检查点（checkpoint）的参数名、形状与数据类型流式送出权重，每个推理进程（Worker）收到后交给 `model.load_weights(...)`，各卡按自己的 `TP / EP` 角色原地截取本地那一份写回既有显存槽位。

具体走哪条传输通道，**先看训练和推理是否共用同一张物理 NPU，再选后端**。哪怕两个进程跑在同一台服务器的 0 号卡和 1 号卡上，它们依然属于“跨物理卡”；判断是否真同卡，要看环境变量 `ASCEND_RT_VISIBLE_DEVICES` 映射后的物理芯片编号，而不是只看进程里的逻辑编号 0（物理卡可见性与分配器环境细则见[昇腾运行时与调优](ascend-runtime-and-tuning.md)）。

```wiki-diagram
file: vllm-ascend-for-rl-fig-handover-guardrails
```

两条硬件交接路径各有一套明确分工：
- **模式 A · 同物理卡分时轮占（`sleep` + `npu_ipc`）**：同一张 NPU 的显存无法同时容纳训练和推理所需的张量时，两个阶段轮流使用显存。一轮生成结束后，让推理引擎执行[二级休眠](sleep-mode.md)（`level=2`），释放 KV 缓存并丢弃推理侧权重，把显存全让给训练端做前向反向传播；训练算完新权重后，推理端先只唤醒权重内存（`wake_up` 指定 `weights` 标签），再走 **NPU IPC**（进程间共享昇腾设备内存的句柄机制）把训练端张量句柄传给推理进程，由推理进程按物理设备标识重建张量并调用 `model.load_weights` 完成装载，随后再唤醒 KV 缓存（`kv_cache` 标签）并恢复调度。注意两件事：**后端名必须写 `npu_ipc`（不能照抄上游的 `ipc`）**；而且它仍要重建句柄、分片装载权重，不能误以为整轮更新是“零拷贝免开销”。此外，在 `v0.30.0` 基线中，引擎核心只有在确认**全部**休眠标签都已唤醒后才会恢复内部调度——双池二级深睡后单唤醒 `weights` 时调度器仍保持暂停，但一旦补唤最后一个休眠标签 `kv_cache`（或不带标签一键全唤醒），内部调度即自动放行（详见[睡眠模式](sleep-mode.md)）。工程上训练控制端必须在权重装载完毕、`kv_cache` 重建完成且放流前校验通过前由外部继续挡住新流量（若前置另行调用过 `/pause`，结束后再配套 `/resume`）。
- **模式 B · 跨物理卡常驻（`pause` + `hccl`）**：训练集群和推理集群各占独立物理卡，推理端无须为了训练而休眠，只需 `pause` 拦住新请求即可常驻显存。首次传输前，训练发送端与所有推理 Worker 共同建立一个独立的 HCCL 通信组；更新时发送端广播权重，推理端接收并原地装载。**通信组总规模 `world_size` 必须把发送端自己算进去**，且推理端在计算全局通信编号（rank）时会自动加上 **DP**（Data Parallel，数据并行复制组）的组偏移，防止不同 DP 组内相同的局部编号撞车。为了减少上千个参数逐个广播的通信握手次数，HCCL 与 NPU IPC 均支持 **packed 打包路径**——把多个小权重拼进连续缓冲区批量传输（缓冲大小与个数由发送端随更新信息下发）。

用最小跨卡拓扑算一次通信组人数，避免配错 `world_size` 卡死握手（1 个训练发送端 + 2 个推理 Worker 的教学示意）：

$$\text{world\_size} = 1_{\text{trainer}} + N_{\text{workers}} = 1 + 2 = 3$$

| HCCL 权重更新通信组角色（教学示意） | 编号计算 | 角色与结果 |
| --- | --- | --- |
| 通信组总规模 `world_size` | $1\text{ 发送端} + 2\text{ 推理 Worker}$ | **3 个参与者** |
| 第 1 个推理接收 Worker | $0 + 1$ | **rank 1** |
| 第 2 个推理接收 Worker | $1 + 1$ | **rank 2** |

**为什么还要在启动时开启统一开关 `rl_config.enabled: true`？** 在昇腾 NPU 上，普通在线推理默认配置 `weight_nz_mode=1`（会把受支持的量化权重转换成昇腾专用的分形块排布 **FRACTAL_NZ**；普通 BF16 权重虽仍保持常规行主序 ND 排布，但 `v0.30.0` 的权重更新与唤醒守卫只检查配置项非零即直接拦截，详见[睡眠模式](sleep-mode.md)），并在显存分配器里开启可扩展内存段 `expandable_segments:True`。一旦进入 RL 频繁换权重和同卡休眠场景，这两项默认配置反而会闯祸：非零 `weight_nz_mode` 会触发更新/唤醒守卫报错（且转 NZ 权重原地重载存在精度错位风险），而 `expandable_segments` 与休眠模式的显存池回收互斥。

因此从 `v0.30.0` 起，只要配置 `--additional-config '{"rl_config": {"enabled": true}}'`，框架会自动落闸三道强制护栏，同时把三项高代价开关保持默认关闭（按需手动开启）：
1. **自动清零 `weight_nz_mode=0`**：强制把权重保持在常规稠密行主序排布（**ND 布局**），防止换权重精度出错（若开启更新时 `weight_nz_mode` 仍非零，Worker 会直接报错拒绝）。
2. **尝试剥离 `expandable_segments`**：从环境变量 `PYTORCH_NPU_ALLOC_CONF` 中剔除 `expandable_segments:*`。**这里藏着一个极易踩中的初始化顺序细节**：如果启动命令**没有**同时加上 `--enable-sleep-mode`（且环境变量里未设置 `max_split_size_mb` 或 `garbage_collection_threshold` 等互斥键），平台在配置检查尾段仍会重新把 `expandable_segments:True` 补回去；只有同时开了 `--enable-sleep-mode`（或设了互斥键），它才会最终保持移除。
3. **写入 `VLLM_SERVER_DEV_MODE="1"`**：自动开放 `/pause`、`/resume`、`/sleep`、`/wake_up` 及权重更新等控制端点（只应暴露在可信的内部训练网络，严禁面向公网）。

三项默认关闭（`false`）的子开关则分别按需选用：`sleep_mode_extra_cleanup` 会在同卡休眠时把 HCCL 通信域和 ACLGraph 工作区也一并释放以榨出更多显存，代价是唤醒时必须重新建域、重新录图（详见[睡眠模式](sleep-mode.md)）；`enable_training_consistency` 与 `enable_batch_invariant` 则用来治理下一节要讲的数值漂移问题。总开关**不会**替你自动配上 `--weight-transfer-config`，也不会隐式开启 `--enable-sleep-mode`。

## 除了回答文本，推理端还要把哪些训练信号交回给算法？

普通对话服务只要把可读的中文或英文文本发给用户就行，但 RL 训练框架消费的是“能直接拿来算梯度的数值样本”。如果推理端只返文本、训练端再重新分词，常常会因为空格、换行或特殊控制符切分不一致导致词元序列错位。因此推理端按训练算法需要，提供五类额外信号与接口：

- **生成与提示词对数概率（`logprobs` / `prompt_logprobs`）**：模型对每个词元概率取自然对数的值，用于 PPO/GRPO 计算重要性采样比值与 **KL 散度**（衡量新旧策略概率分布偏离程度的惩罚项；它反映模型生成时的置信度，本身不是回答对错的奖励分）。生成词元与提示词的对数概率分属两类字段，按需索取；注意 `prompt_logprobs` **不支持流式 completions**。
- **MoE 专家路由记录（Router Replay，简称 R3）**：在 **MoE**（Mixture of Experts，混合专家模型，每个词元只挑少数几个专家前向计算，原理见[专家并行](expert-parallel.md)）里，微小的浮点累加差异就会让同一个词元在训练侧和推理侧落进不同专家。开启 `--enable-return-routed-experts` 后，非流式响应里的 `choices[].routed_experts` 会附带一段 **base64**（把二进制数据编成文本放进 JSON 的编码方式）编码的 NumPy 数组，解码后的三维形状为 `(num_tokens - 1, num_layers, num_experts_per_tok)`——之所以减 1，是因为最后一个刚采样出来的词元还没有再次送回模型做前向，自然没有专家路由记录。未开启捕获或请求在前向前被中止时该字段可为空；推理端只负责“录下来”，真正消费和重放由训练框架完成。在 `v0.30.0` 中该功能强制要求新一代运行器 **MRV2**（显式设 `VLLM_USE_V2_MODEL_RUNNER=1`；`v0.32.0rc+` 已默认切至 MRV2）。
- **直传词元编号接口（`tokens-only` / Scale-out API）**：通过 `/inference/v1/generate` 直接收发原始 `token_ids`、`sampling_params` 以及概率与路由字段，彻底消灭“解分词→再分词”失真。纯编号服务传 `--tokens-only` 跳过分词器初始化；若要同时保留常规 OpenAI 文本接口，在 `v0.30.0` 及以上传 `--enable-scale-out`。
- **智能体工具交互与定向 DP 路由**：在**多步工具交互强化学习（Agentic RL）**中，模型生成工具调用后由外部环境执行并把结果拼回对话提交下一轮，推理端只需开启 `--enable-auto-tool-choice` 和与模型匹配的 `--tool-call-parser`。如果外部调度器想把多轮请求固定发给某个数据并行组，可通过请求头 `X-data-parallel-rank` 指定目标 DP 编号（前提是配合外部路由器、未启用内置 `vllm serve router` 或 `--dp-routing-config`，且编号在部署范围内；这控制的是“请求去哪组卡”，和 MoE 内部选专家是两个层面）。
- **轨迹重放（Trace Replay）**：开启 `--enable-trace-replay` 后，请求可在 `sampling_params` 里传入预定序列 `trace_decode_token_ids`，推理端强制按这串词元一步步推进，同时用模型真实输出的 logits 分布算出每一步的 `logprobs`。它与 R3（记录专家编号）目的不同，也不代表模型自己采样时会生成这串文字，同样依赖 MRV2 与 `/inference/v1/generate`。

| 训练信号 / 接口 | 推理端返回或执行什么 | 关键前提与限制 |
| --- | --- | --- |
| `logprobs` / `prompt_logprobs` | 生成或提示词词元的自然对数概率 | `prompt_logprobs` 不支持流式 completions；不是奖励评分 |
| Router Replay（R3） | `(num_tokens - 1, num_layers, num_experts_per_tok)` 专家选择数组 | 仅非流式返回 base64 NumPy；`v0.30.0` 须设 `VLLM_USE_V2_MODEL_RUNNER=1` |
| `tokens-only` / Scale-out API | 经 `/inference/v1/generate` 直接收发 `token_ids` 与概率/路由 | 省去往返分词；专用模式用 `--tokens-only`，保留 OpenAI 路由用 `--enable-scale-out` |
| Trace Replay | 按预定 `trace_decode_token_ids` 推进并记录真实分布 `logprobs` | 须同时启用 `--enable-trace-replay` 与 MRV2，并通过 `/inference/v1/generate` 调用 |

## 为什么采样概率会和训练侧对不上？分清训推一致与批不变

RL 训着训着最怕遇到**训推对数概率漂移（rollout-training logprob drift）**：推理引擎刚刚采样时给出的旧概率 $\log \pi_{\text{old}}$，和训练框架拿着同一套权重重新前向算出的概率对不上。偏差一旦放大，PPO/GRPO 里的重要性采样比值就会失真，轻则奖励曲线震荡，重则策略直接训崩。

在昇腾 NPU 上，这种漂移主要来自**三股完全独立的源头**，必须对症下药，不能把不同开关混为一谈：
1. **源头一 · 训推算子与权重排布不一致（训练侧 vs 推理侧）**：训练框架通常用常规 ND 权重配合 FlashAttention 算注意力，而推理端默认走**昇腾融合注意力算子 FIA** 与分形权重排布 **FRACTAL_NZ**，浮点累加顺序和内存排布都不同。开启 `rl_config.enabled: true` 先把 `FRACTAL_NZ` 关掉；若还要进一步对齐注意力计算路径，才额外打开 `enable_training_consistency: true`——在未启用预填充上下文并行（`PCP == 1`）时，支持的稠密与**分组查询注意力（GQA）**模型会切到**第三代闪电注意力适配层 FA3**（需额外安装 `flash_attn_npu_v3`）。但注意：**FA3 不支持 MLA（多头潜在注意力）与稀疏注意力 SFA**，遇到它们会直接报错拒绝（详见[注意力后端家族](attention-backend-family.md)）。
2. **源头二 · 动态合批引起的非确定性（推理侧自己和自己打架）**：在线推理为了高吞吐会把长短不一的请求动态拼成一个批次。批次里邻居变了、总词元数变了，矩阵乘与归约的分块累加顺序也会微调，导致同一道题单独跑和混在 32 条批里跑，算出来的 logits 出现微小抖动。治理这股源头靠的是 **`enable_batch_invariant: true`**（批不变模式，详见[批不变性](batch-invariance.md)）。它依赖批不变算子后端——既可由匹配版本源码执行 `csrc/build_batch_invariant_ops.sh` 编译安装昇腾原生 `batch_invariant_ops` 扩展包，也可在未装该包时由 Triton 确定性持久化核补位（预编译 wheel 默认不含自编 AscendC 批不变包，仅设环境变量不会自动补装），并配合分段图模式 `PIECEWISE` 及手动关闭分块预填充与前缀缓存等调度限制。**打开 FA3 不等于打开了批不变，打开批不变也不等于打开了 FA3**；且 `enable_batch_invariant` 设为 `false` 时，外部原本设好的 `VLLM_BATCH_INVARIANT` 环境变量会被原样保留。
3. **源头三 · 低精度量化与 MoE 路由翻转**：若推理端用 **8 位整数量化（W8A8）**跑 rollout 而训练端保持 **16 位脑浮点（BF16）**，量化舍入本身就会引入概率差；而在 MoE 模型中，极小的 logits 差一旦跨过门控阈值就会把词元送进完全不同的专家，此时须结合 R3 专家路由重放对齐训练前向。

## 复杂拓扑与量化模型接入前要核对哪些条件

从 `v0.34.0` 起（延续至 `main`），`vllm-ascend` 还新增了 **`sparse_hccl`（稀疏权重更新）** 后端：当微调或稀疏更新只改动了少量参数时，训练端只按检查点参数名、完整形状与扁平索引广播被改动的局部元素，由推理端本地映射到 `TP / EP` 分片。但它有严格的适用前提：两端必须从完全相同的检查点起步；权重必须是未量化的普通 **ND 排布**（`weight_nz_mode=0`），专家放置固定（关闭动态负载均衡 EPLB），且不支持流水线并行 PP、FRACTAL_NZ、**融合计算通信算子 MC2** 专家权重列表、投机草稿模型和打包稀疏更新；通信组人数按 `1 + TP × DP` 计算（不再额外乘 `EP`），且训练端显存仍须放得下完整 BF16 模型。若稀疏更新中途失败，必须保持推理暂停并恢复共同基线或重启引擎，绝不能拿改了一半的模型继续生成。

无论是标准的 `Qwen3-8B` / `Qwen3-30B-A3B`，还是更复杂的多机、量化与混合架构模型，接入 RL rollout 前都要逐项过四道关：
1. **核对版本与传输后端匹配**：确认所有跨机 Worker 都能被外层框架同步暂停与唤醒；`v0.30.0` 注册了 `hccl` 与 `npu_ipc`，`v0.32.0rc` 补齐 `hccl` 训练端工厂，`v0.34.0+` 才提供 `sparse_hccl`（且不适用于量化模型）。
2. **核对注意力后端与 `PCP` 条件**：确认模型不是 MLA / SFA 架构再开 `enable_training_consistency`；即便开启 PCP 绕过了启动期 FA3 校验，也不代表该架构已具备训推注意力一致能力。
3. **核对混合层与自定义算子的批不变覆盖**：若模型含线性注意力或自定义融合算子，需按[批不变性](batch-invariance.md)逐层核实是否落在确定性替换范围内。
4. **核对低精度量化元数据同步**：若在量化模型（如 W8A8）上做权重热更新，除主权重外，`scale / offset` 量化元数据及与训练框架的端到端同步均须单独实测验证。

> 历史双机异构混合模型 `GLM-5.3-Flash`（`db701c1f`、`TP8 / DP2 / EP16`、`W8A8`）接入 RL 的具体四道关卡与旧版环境变量核对，已独立归档至 [双机 GLM 接入 RL 的四道异构关卡](glm-5-3-flash-ascend-runtime.md#双机-glm-接入-rl-的四道异构关卡)。

## 换权重后如何检查训练和推理是否一致

上线 RL 训推协同前，推荐先在[推理工作台](#/tools)核对 `rl_config`、`weight_nz_mode`、`--enable-sleep-mode` 与 MRV2 版本冲突；若运行期遭遇 `FRACTAL_NZ` 拒检、HCCL 握手卡死或状态机报错，可对照[推理排障总纲](inference-troubleshooting.md)定位首错节点。下表汇总高频误解与生产红线：

| 常见误解 / 生产踩坑 | 真实机制与硬边界 | 正确做法 |
| --- | --- | --- |
| “打开 `rl_config.enabled` 就自动开始训练并配好传输” | 它只把推理端切入 RL 护栏模式，不配置传输引擎也不隐式开启休眠；评分、反传与优化器仍在训练框架 | 显式传入 `--weight-transfer-config`（同卡另加 `--enable-sleep-mode` 与 `VLLM_WORKER_MULTIPROC_METHOD=spawn`） |
| “`POST /pause` 之后就能把显存腾给训练” | `pause` 只拦截请求调度，不释放全部显存；跨卡训练通常只需暂停保护边界，同卡才需休眠 | 同卡轮占走 `sleep(level=2) → wake weights → 换权重 → wake kv_cache → resume` |
| “选 `mode=keep` 最省事，不用等也不丢样本” | `keep` 冻结旧请求与旧 KV 缓存，换完新权重继续吐字会把新旧两版模型拼进同一条样本（且 `clear_cache` 对它无效） | 凡涉及权重更新，必须选 `mode=wait` 或 `mode=abort` |
| “`sleep(level=2)` 唤醒后立刻放行流量” | 二级休眠已丢弃权重；单唤醒 `weights` 虽因 `kv_cache` 仍休眠而暂不恢复内部调度，但一旦补唤 `kv_cache`（或不带标签一键全唤醒）即放行调度，若未装完新权重会读到未初始化脏显存 | 先 `wake_up?tags=weights` 装完兼容新权重，再 `wake_up?tags=kv_cache` 并跑通贪心探针，外层控制器全程挡住外部新流量直至完成（另调过 `/pause` 时再补 `/resume`） |
| “开了 `rl_config` 就一定关掉了 `expandable_segments`” | 若未开启 `--enable-sleep-mode` 且未设互斥分配器键，平台初始化尾段会重新补回 `expandable_segments:True` | 同卡休眠场景必须同时传入 `--enable-sleep-mode`，并在启动日志核实生效的 `PYTORCH_NPU_ALLOC_CONF` |
| “同卡填 `ipc`、或在 `send_weights` 外手动套 `start/finish`” | Ascend 实际注册后端名为 `npu_ipc`（非上游 `ipc`）；且 `NPUIPCTrainerWeightTransferEngine.send_weights()` 已内置 `start → update → finish` | 后端写 `npu_ipc`；使用 trainer 工厂时仅在暂停后调一次 `send_weights()`，切勿外层重复调 `start` |
| “HCCL 发完再去触发接收，或忽略接收线程异常” | HCCL 广播是双边阻塞集合通信，先等一侧结束会死锁；HTTP 接收线程结束不代表没抛错 | 训练发送与推理接收必须并发发起，并把 HTTP 接收线程中的异常回传主控制流程 |
| “开了 FA3 或批不变就能保住任意模型零漂移” | FA3 对齐注意力（拒 MLA/SFA 且需无 PCP），批不变消合批抖动（需源码重编算子），两者互不包含；MoE 路由翻转还需 R3 | 按模型架构与算法需求独立开启，并在非流式响应中核对 `logprobs` 与 `routed_experts` |

## 对照源码

### 怎么开与更新状态机

以下配置示例基于 **`v0.30.0` 主基线（`vllm-ascend@c09d3e20` + `vllm@ced6857a`）**，以 `Qwen/Qwen3-8B` 演示参数结构（配置示意，未在设备实跑）。跨物理卡部署开启统一 RL 模式并指定 `hccl` 传输引擎：

```bash
vllm serve Qwen/Qwen3-8B \
  --additional-config '{"rl_config": {"enabled": true}}' \
  --weight-transfer-config '{"backend": "hccl"}'
```

同物理卡场景改用 `--weight-transfer-config '{"backend": "npu_ipc"}' --enable-sleep-mode` 并设置 `VLLM_WORKER_MULTIPROC_METHOD=spawn`；若通过 HTTP 传递 IPC 句柄，需在受控内网额外设置 `VLLM_ALLOW_INSECURE_SERIALIZATION=1`。每轮更新的控制面与双后端数据面遵循如下状态机（`POST /pause?mode=wait` 排空，旧参数 `clear_cache` 与 `wait_for_inflight_requests` 均已标为弃用；完成后 `POST /resume`）：

```wiki-diagram
file: vllm-ascend-for-rl-update
```

使用 `NPUIPCTrainerWeightTransferEngine` 时，`trainer_init` 负责向 Worker 发送初始化信息，`send_weights` 内部自动包办一轮 `start → update → finish`，外层暂停后直接调用 `send_weights` 即可，勿重复调用 `start` 触发重入报错。若要验证 Trace Replay，在 `v0.30.0` 中设 `VLLM_USE_V2_MODEL_RUNNER=1` 并附加 `--enable-trace-replay` 与 `--enable-scale-out`（或 `--tokens-only`），向 `/inference/v1/generate` 发送包含 `trace_decode_token_ids` 的请求（编号须来自现场模型分词器）：

```json
{"request_id":"replay-01","token_ids":[151644,8948,198],"sampling_params":{"trace_decode_token_ids":[15,284,1026,374],"logprobs":1}}
```

### 会报什么错

以下均为 `vllm-ascend@c09d3e20` 源码中的原文报错字符串（对应异常定位可结合[推理排障总纲](inference-troubleshooting.md)）：

| 触发条件 | 源码报错原文 | 位置（`c09d3e20`） |
| --- | --- | --- |
| 未配传输引擎就初始化或更新 | `Weight transfer not configured. Please set weight_transfer_config to enable weight transfer.` | `worker/worker.py#L308-L309` |
| 开启更新时 `weight_nz_mode` 仍非零 | `FRACTAL_NZ mode is enabled. This may cause model parameter precision issues in the RL scenarios. Please set weight_nz_mode=0 via --additional-config, or enable additional_config.rl_config (enabled: true) which disables NZ automatically.` | `worker/worker.py#L320-L325` |
| 上一轮未 `finish` 又调 `start` | `start_weight_update called while a weight update is already active. Call finish_weight_update first.` | `worker/worker.py#L332-L334` |
| 未 `start` 就调 `update_weights` | `start_weight_update must be called before update_weights.` | `worker/worker.py#L349` |
| HCCL 接收前未建通信组 | `HCCL weight transfer not initialized. Call init_transfer_engine() first.` | `distributed/weight_transfer/hccl_engine.py#L187` |
| 未开 PCP 且开训推一致时遇 MLA / SFA | `FA3 backend does not support MLA and SFA.` | `platform.py#L1493` |
| `v0.30.0` 下在 MRV1 开 Router Replay | `routed-experts capture (--enable-return-routed-experts) is only supported by the V2 model runner; set VLLM_USE_V2_MODEL_RUNNER=1 or drop the flag.` | `platform.py#L1644-L1647` |

### 开销与什么时候别开

权重更新会占用卡间通信带宽或打包缓冲区，并使 rollout 在安全边界停顿等待：HCCL 普通路径每个参数各广播一次，packed 路径按缓冲大小批量发送；NPU IPC 省去跨卡广播但仍需句柄重建与模型装载。同卡开启 `sleep_mode_extra_cleanup` 会销毁并重建 HCCL 进程组与 ACLGraph 工作区，换取更多显存的同时显著拉长唤醒耗时。**只做固定权重在线推理时切勿开启 `rl_config`**（避免关闭 `FRACTAL_NZ` 带来额外性能损失并暴露开发控制端点）；FA3 训推一致、批不变与 Router Replay 也应按训练算法实际需要逐项开启。

### 源码位置与核验边界

- **官方指南与配置契约**：RL 总体分工、双部署模式、休眠顺序、权重传输与暂停接口见官方 RL 指南前半段 [S1]；对数概率、Router Replay 格式、确定性 rollout、tokens-only、工具调用与 DP 路由见后半段 [S2]；`rl_config` 默认值、强制护栏与旧配置迁移表见附加配置文档 [S3]；批不变源码重编与预编译 wheel 边界见批不变指南 [S4]。
- **昇腾核心实现（`vllm-ascend@c09d3e20`）**：`RlConfig` 定义与 `apply()` 强制清零 `weight_nz_mode`、剥离 `expandable_segments`、写 `VLLM_SERVER_DEV_MODE` 见 `ascend_config.py` [C5]；`NPUWorker` 的 `sleep` / `wake_up` 额外清理判定、`_check_nz_disabled` 与四步更新状态机见 `worker/worker.py` [C6]；`hccl` / `npu_ipc` 后端与 `npu_ipc` trainer 工厂注册见 `weight_transfer/__init__.py` [C7]；HCCL `world_size` 与 `dp_rank` 偏移计算、普通/打包广播接收见 `hccl_engine.py` [C8]；NPU IPC 句柄接收装载与 `NPUIPCTrainerWeightTransferEngine` 生命周期见 `npu_ipc_engine.py` [C9]；无 PCP 条件触发 FA3 选路见 `platform.py#L246-L256` [C10]；`_set_pytorch_npu_alloc_env` 回补 `expandable_segments`、`_disable_expandable_segments` 与 `_validate_fa3_backend` 见 `platform.py#L1445-L1505` [C11]；Router Replay 要求 MRV2 校验见 `platform.py#L1638-L1648` [C12]。
- **上游 vLLM 入口与异步 RL 版本契约**：`vllm@ced6857a` 的 `/pause`（`abort` / `wait` / `keep` 及已弃用参数）与 `/resume` 路由见 `entrypoints/serve/dev/rlhf/api_router.py` [C13]；`--tokens-only` / `--enable-scale-out` 注册 `/inference/v1/generate` 见 `entrypoints/scale_out/factories.py` [C14]；`enable_trace_replay` 配置字段见 `config/model.py` [C15]。`vllm@65ada0c4` 异步 RL 权重切换、策略版本滞后与 KV 缓存一致性边界见 `docs/training/async_rl.md` [S16][S17]；`vllm-ascend@d9945916` 对应 RL 指南暂停/休眠说明与最新 `NPUWorker` 权重更新守卫见 `docs/source/user_guide/feature_guide/rl.md` [S18] 与 `vllm_ascend/worker/worker.py` [C19]。
- **核验与实测边界**：`world_size = 1 + 2 = 3` 为教学示意拓扑 [A]；本页配置片段与接口对照自固定 commit 源码与官方文档，尚缺真实昇腾 NPU 集群上的完整 RL 训推端到端耗时、换权重吞吐与显存水位实测曲线 [I]。跨 `v0.30.0 / v0.32.0rc / v0.34.0 / main` 四版本的引擎注册、上游状态机收口、稀疏更新与 `/pause` 路径迁移见本节上方「版本差异」四版本演进表。
