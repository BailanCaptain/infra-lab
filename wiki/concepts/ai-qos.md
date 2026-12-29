---
id: ai-qos
title: AI QoS：共享链路拥塞时，哪类流量先走
type: feature
legacyAnchors:
  放到-glm-双机一个-token-会遇到什么: 硬件与拓扑适用范围atlas-a3-超节点网络-vs-atlas-a2-与昇腾-950
  复杂异构实战对照glm-双机部署下的表现与边界: 硬件与拓扑适用范围atlas-a3-超节点网络-vs-atlas-a2-与昇腾-950
  哪些理解最容易带偏: 数据怎样进入对应的队列
  常见误解: 数据怎样进入对应的队列
  生产边界与防坑速查表: 端点与交换机配套核对与回滚边界
summary: >-
  AI QoS 在受支持的 Atlas A3 网络上按搬运引擎（AIV / SDMA / PCIEDMA）给流量打源标签、映射虚拟通道并设置严格优先级，在共享出口拥塞时让关键通信先走；同时讲清端点与交换机两步配套、恢复边界及运维红线。
aliases:
  - AI QoS
  - AI QoS Feature
  - ai_qos
  - 流量 QoS
  - 虚拟通道 VL
  - Virtual Lane
  - UB 交换机 QoS
  - hccs qos remap
  - 严格优先级调度
  - MASTER_ID_SDMA
  - aiqos_table
  - tools/ai_qos.py
  - AI QoS 配置
  - AI QoS 流量优先级
  - Ai_QoS_introduction_en
  - 服务质量
  - 网络服务质量
  - 虚拟通道优先级
  - SDMA_D2D
  - SDMA_H2D
  - PCIEDMA_H2D
  - QoS
  - SDMA
  - PCIEDMA
  - DSMI
  - strict priority
  - 共享链路拥塞
chapters:
  - '07'
  - '09'
order: 140
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/Ai_QoS_introduction_en.md#L1-L88'
  - 'vllm-ascend@4fdaeb39:tools/ai_qos.py#L10-L55'
  - 'vllm-ascend@4fdaeb39:tools/ai_qos.py#L131-L175'
  - 'vllm-ascend@4fdaeb39:tools/ai_qos.py#L178-L267'
  - 'vllm-ascend@4fdaeb39:tools/ai_qos.py#L270-L319'
  - 'vllm-ascend@4fdaeb39:tools/ai_qos.py#L322-L473'
  - 'vllm-ascend@4fdaeb39:tools/ai_qos/CMakeLists.txt#L1-L61'
  - 'vllm-ascend@4fdaeb39:tools/ai_qos/ai_qos.cpp#L23-L120'
  - >-
    https://docs.vllm.ai/projects/ascend/en/v0.27.1rc1/user_guide/feature_guide/Ai_QoS_introduction_en.html
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: hardware-devices
    kind: builds-on
    note: AI QoS 仅面向 Atlas A3 拓扑与超节点交换机，需先分清板卡、逻辑设备与机内高速互联
  - to: device-memory
    kind: builds-on
    note: 主机侧 KV 卸载搬运与设备间通信共用出口，先区分主机内存与设备显存两类容量池
  - to: kv-cache-cpu-offload
    kind: builds-on
    note: 主机侧 KV 换出与预取正是共享链路上与关键计算通信争用出口的后台流量来源
  - to: ascend-950-execution-interconnect
    kind: builds-on
    note: 从共享出口排队与关键路径视角对照底层互联争用与多类流量优先级隔离
  - to: ascend-runtime-and-tuning
    kind: alternative-to
    note: 本页工具配置 A3 UB 交换机与端点 VL，而跨机 RoCE 的 HCCL_RDMA_TC/SL 与建链/执行双超时归运行时环境变量管
contradicts: []
updated: '2026-12-28'
origin: direct
---

## 计算在等通信，后台搬运却占着链路，怎么办？

多卡推理开启主机侧 **KV cache（键值缓存）** 换出与预取后，后台经 **SDMA** 把下一层历史状态搬回卡上的大块流量，会与当前层急需的算子下发（如经 **PCIEDMA**）或跨卡通信挤在 **UB Switch（灵衢 Unified Bus 交换机）**的共享出口上。**AI QoS**（Quality of Service，服务质量）先把不同硬件搬运通道的流量放进不同的 **Virtual Lane（VL，虚拟通道）** 做队列隔离，再由交换机决定拥塞时先服务哪个通道。

下图以可被当前 `v0.34.0` 工具实际区分的两条硬件通道为例：高优通道（如默认高优的 **PCIEDMA** 算子下发）急着通过出口，低优通道（如默认低优的 **SDMA** 后台 KV 预取/卸载）排在前面；假设出口刚空闲且四份数据都尚未发出：

```wiki-diagram
file: ai-qos-intuition
```

图中 **strict priority（SP，严格优先级）**每次总是选择最高优先级的非空 VL 先发送；VL 与物理带宽的区别、UB/SP 的同名术语及 Atlas A3 支持范围见 [CANN/HCCL 的 AI QoS 概述](cann-hccl.md#ai-qos-怎样处理共享链路上的争用)。

## 为什么要区分流量，代价由谁承担？

**同一条链路上，有的数据晚到会立刻卡住当前层计算，有的数据晚到暂时只影响下一层准备。** 在 `v0.34.0` 主基线上，AI QoS 按硬件搬运引擎把流量分为 **3 类通道**：

- **`AIV`（AI Vector 向量核通道）**：向量核发起的设备间通信（如专家派发/回收）与算子下发（受当前底层驱动限制暂不生效）；
- **`SDMA`（System DMA，系统直接内存搬运通道）**：承担经 SDMA 走的设备间集合通信（如 `All-Reduce` / `All-Gather`）以及主机与设备间的 KV 换出与预取；
- **`PCIEDMA`（PCIe DMA，外设总线直接搬运通道）**：经 PCIe 总线的算子下发搬运。

以 `v0.34.0` 在 **Atlas A3** 上运行长上下文 **`Qwen3-8B`** 或多卡 **`Qwen3-30B-A3B`** 并开启[逐层 KV 换出](kv-cache-layerwise-offload.md)为例：系统把暂不访问的历史缓存移到主机内存，同时在当前层执行算子下发与跨卡通信期间，后台经 `SDMA` 提前取回下一层所需 KV。原本用来掩盖搬运耗时的重叠会制造共享出口争用——AI QoS 可把不同硬件通道隔进独立 VL，让高优通道（如默认高优的 **`PCIEDMA` 算子下发**，目标 `VL 3`）在拥塞时优先越过低优的 **`SDMA` 后台搬运**（目标 `VL 4`）。

**必须认清一条同通道反例**：在 `v0.34.0` 的三键接口里，**经 SDMA 走的设备间集合通信（如 All-Reduce / All-Gather）与经 SDMA 走的主机侧 KV 换出/预取全部归入同一个 `--SDMA` 通道（源标签 `6` → 目标 `VL 4`）**，因此无法用本工具把“SDMA 集合通信”排到“SDMA KV 预取”前面；同时受当前驱动限制，`AIV` 通道配置暂不生效。只有分属不同有效硬件通道（如 `PCIEDMA` vs `SDMA`）的争用流量，才能通过本页工具错开优先级。

代价完全落在被延后的低优先级流量上。只要高优先级队列持续非空，严格优先级就会让低优先级一直等；如果低优的后台 KV 预取因此晚到，下一层开算时仍得停下来等它。因此评估收益必须同时观察高优通道等待与下一层状态到达时刻，不能只看单段通道变快。

| 机制 | 决定什么 | 在哪里起作用 |
|---|---|---|
| [推理调度器](vllm-scheduler.md) | 哪些请求进入本轮计算、各分多少 token 预算 | 引擎队列与计算预算 |
| [KV 换出与预取](kv-cache-layerwise-offload.md) | 哪些历史状态何时在主机与设备间搬运 | 主机内存与设备显存之间 |
| **AI QoS** | 已发出的不同硬件通道流量争用出口时谁先走 | 端点源标签与交换机 VL |

网络规则只认搬运通道与源标签，不识别具体用户或推理请求。

## 分开排队后，一次等待会怎样变化？

**QoS 改变的是排队顺序，不凭空增加物理带宽，收益与代价必须放在同一时间轴里看。** 用一个对应 `tools/ai_qos` 可实际区分通道（`PCIEDMA` 高优 `VL 3` vs `SDMA` 低优 `VL 4`）的可手算教学示意：出口刚空闲，队列中已有三份 `SDMA` 后台状态搬运数据，一份高优 `PCIEDMA` 流量紧接着到达；假设每份占 `1` 个等长发送时隙，四份都尚未发送，后面也不再来新数据。

共享 **FIFO（First-In First-Out，先到先服务）**队列会先发完三份 `SDMA` 状态再发高优 `PCIEDMA`；严格优先级（SP）则把高优 `PCIEDMA` 放进高优先级 VL 第 `1` 隙发出，三份 `SDMA` 依次顺延（此处仅用 FIFO 作排队对照，不声称关闭工具后所有交换机默认采用 FIFO）：

$$T_{\text{saved}} = T_{\text{FIFO}} - T_{\text{SP}} = 4 - 1 = 3\text{ 时隙}, \qquad T_{\text{total}} = 3 + 1 = 4\text{ 时隙}$$

| 指标（`4` 份等长数据：`3×SDMA` + `1×PCIEDMA`，教学假设） | 算式 | 结果 |
|---|---|---|
| 按到达顺序（FIFO）时高优 `PCIEDMA` 完成时刻 | $3\text{ 个低优时隙} + 1\text{ 个高优时隙}$ | **`4` 时隙** |
| 严格优先级（SP）时高优 `PCIEDMA` 完成时刻 | $0\text{ 个等待时隙} + 1\text{ 个高优时隙}$ | **`1` 时隙** |
| 高优流量节省的等待时间 | $4 - 1$ | **`3` 时隙** |
| 最后一份 `SDMA` 额外等待 | $4 - 3$ | **`1` 时隙** |
| 两种顺序全部发完的总时长 | $3 + 1$ | **`4` 时隙** |

总工作量没变，高优通道提前 `3` 个时隙，代价是低优 `SDMA` 搬运整体顺延 `1` 个时隙。真实数据包长度不一且持续到达，已经发到链路上的低优先级包也不会被中途打断；把时隙换算为毫秒须依赖具体交换机行为与实测数据。

## 数据怎样进入对应的队列？

**先按搬运通道分类并在发送端写源标签，再由交换机把带标签流量映射到目标 VL 并设优先级。** 下图把四时隙排队效果、三类硬件通道的「端点打标 → 交换机重映射」连线、两步运维配套与三条红线放在同一画面对照：

```wiki-diagram
file: ai-qos-fig-vl-priority-lanes
```

沿上图下半部，在 `v0.34.0` 主基线上整条链路依次走三步：

1. **端点打标签（Host 侧驱动写固定源标签）**：按硬件通道写入源 QoS 标签——`AIV` 写标签 `4`，`PCIEDMA` 写标签 `5`，`SDMA` 写标签 `6`。
2. **交换机合路到目标 VL**：同一通道按底层访存缓存属性拆出的 `cacheable`（初始 VL `0`）与 `noncacheable`（初始 VL `1`——注意这是硬件访存缓存属性名，并非指有无 KV cache）两路流量，经交换机映射规则（`hccs qos remap` / `hccs vl remap`）共同汇入该通道唯一的目标 VL：`AIV` 到 **VL `2`**，`PCIEDMA` 到 **VL `3`**，`SDMA` 到 **VL `4`**。
3. **设置严格优先级（SP）**：参数 `low / middle / high` 只改变目标 VL 的优先级数值 **`1 / 2 / 3`**（`hccs sp`）。默认 `--mode auto` 与 `manual` 均只读取预设等级表一次性生成配置（默认 `AIV = high`［`3`］、`PCIEDMA = high`［`3`］、`SDMA = low`［`1`］），源码中没有在线观测负载的调参循环或运行期分支；若把三类流量全部设为 `high`，同一有限带宽出口便失去先后区分。两队都有数据时，交换机先服务优先级更高的目标 VL。**源标签号、目标 VL 编号与优先级数值是三个独立字段，互不替代**（VL 编号只是通道 ID，VL `2` 并不因编号小于 VL `3` 而天然优先）。

**两步配套与跨机 RoCE 分工边界**：

- **端点与交换机必须成对生效，且生命周期独立于推理进程**：脚本 `python -m tools.ai_qos` 只写本机 NPU 端点驱动并把交换机命令打印在屏幕上，必须由管理员登录 **UB Switch（统一总线交换机）**执行并 `commit` 后，队列隔离与优先级才真正生效（执行分工见 [CANN/HCCL 的配置说明](cann-hccl.md#怎么开)）。配置持久化在设备驱动与交换机侧，推理进程退出不会自动关闭 QoS；恢复基线必须走端点 `unset` 与交换机 `undo` 两步。
- **整条 `SDMA` 通道统一分级**：`v0.34.0` 的 `--SDMA` 参数同时覆盖经 SDMA 走的设备间通信与主机 KV 换出/预取（全部汇入目标 VL `4`），不再按 D2D / H2D 方向拆成两档。
- **区别于跨机 RoCE 环境变量与 PD 分离 `qos_priority`**：跨机以太网 RDMA 的流量类别与服务等级（`HCCL_RDMA_TC / HCCL_RDMA_SL`）、`AIV` 通信展开及建链/执行双超时（`HCCL_CONNECT_TIMEOUT / HCCL_EXEC_TIMEOUT`），归 [HCCL 运行期调优](ascend-runtime-and-tuning.md#hccl-关键运行期调优aiv-直驱-roce链路-qos-与双超时机制)管理；引擎内跨机 KV 传输的 `qos_priority` 则属于 [PD 分离](pd-disaggregation.md) 另一配置入口，均与本页 A3 UB 交换机 QoS 的 `high / middle / low`、VL 编号和端点源标签分属不同链路层、不可相互换算。

## 硬件与拓扑适用范围：Atlas A3 超节点网络 vs Atlas A2 与昇腾 950

**本页 `tools/ai_qos` 与 UB 交换机映射配方专用于受支持的 Atlas A3 网络（`Atlas 800T A3` 与 `Atlas 900 A3 SuperPoD`），不能跨代套用到 Atlas A2 或昇腾 950。** AI QoS 是启动推理服务前单独执行的设备与交换机配置工具，运行时作用于逐层前向的共享链路通信等待区间：

- **在受支持的 Atlas A3 网络上**：多卡 [TP](tensor-parallel.md) 归约、[EP](expert-parallel.md) 派发与后台 KV 状态搬运争用同一共享出口时，正确配套端点标签与交换机 VL 后，高优先级通道先获转发、低优先级搬运顺延承担等待；它不改变每层通信次数、张量形状或专家分布。注意官方指南明确写明受底层驱动限制，**`AIV` 通道设置当前尚不生效**，不能把「专家派发关键」直接推成「调高 `--AIV` 就会提速」。
- **在 Atlas A2 部署上**：Atlas A2 采用机内 HCCS 与跨机 RoCE，不在本页 A3 UB 交换机 QoS 配方的支持范围内（如历史双机 A2 GLM 案例即未调用该工具，详见[昇腾平台与运行器分册](glm-5-3-flash-ascend-runtime.md)）。
- **向昇腾 950 迁移时**：昇腾 950 的硬件调度、CCU 通信卸载与 `UB 2.0` 互联机制见[950 调度与互联](ascend-950-execution-interconnect.md)；本页核实的 A3 **DSMI**（Device System Management Interface，昇腾设备系统管理接口）工具与交换机命令不能直接当作 950 已验证配方，迁移须按目标产品文档重新核对。

## 端点与交换机配套核对与回滚边界

在容器里先挂载 DSMI 驱动库，给透传的 NPU 设备分配所需权限，并确认宿主机驱动允许容器写入 QoS。能编译扩展只说明找到了头文件和库，写入后还须逐设备读回。

| 场景 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 核验与应对动作 |
|---|---|---|
| **调整 `--AIV high` 期望给 MoE 派发提速但毫无变化** | 官方指南明确注明受底层驱动限制，`AIV` 通道 QoS 配置当前不生效 | 勿把 `AIV` 优先级当有效调优旋钮；聚焦 `SDMA` 与 `PCIEDMA` 分级或查实际通信通道 |
| **执行完 `python -m tools.ai_qos` 就直接压测** | 脚本只改本机端点并把交换机 `hccs` 命令打印在 stdout，不自动下发交换机 | 事先备份交换机原配置，手动登录 UB Switch 执行打印命令并 `commit` 后再验收 |
| **基线采集不完整却继续改写硬件（静默丢回滚条目）** | `_capture_original_qos / sdma_mata / fuse` 遇单通道 `get_qos` 失败仅打印 `not saved for restore` 警告并跳过该通道，随后 `apply` 仍继续重试并可能改写该通道硬件，导致 `ai_qos_state.json` 缺少原值、`unset` 无法还原 | 执行 `apply` 前必须先做独立的端点基线与交换机配置备份；一旦 `stderr` 出现任何 `not saved for restore` / 基线采集不全警告，**立即中止、禁止向交换机 `commit`**，待排清驱动权限后再重跑 |
| **运行 `python -m tools.ai_qos unset` 后忘记复制 `undo` 命令** | `unset` 恢复端点并打印 `undo` 命令后**立即删除 `tools/ai_qos_state.json`**，早于人工登录交换机操作 | 执行 `unset` 前先备份状态文件与终端日志；多次改配应以事先备份的交换机原配置对照回滚 |
| **脚本返回码为 `0` 误以为所有 NPU 都写成功** | `apply` 与 `unset` 未把每次 `get_qos / set_qos / set_bw` 的非零返回码汇总为非零退出 | 逐行核查 `stderr` 错误日志与逐设备读回状态，不能只看命令退出码 |
| **容器内编译 C++ 扩展报找不到 DSMI 头文件或库** | `dsmi_common_interface.h` 与 `libdrvdsmi_host.so` 来自 Ascend **HDK**（驱动与固件套件），仅装 CANN 不含 | 确认挂载驱动目录、安装 `pybind11` 与 Python 开发头，并通过 `-DDSMI_INCLUDE_DIR` / `-DDSMI_LIBRARY` 传入精确路径 |
| **状态文件损坏导致 `unset` 直接退出 `1`** | `tools/ai_qos_state.json` 解析或校验失败后脚本删文件并退出，不会完成端点回滚 | 按脚本指引走维护窗口：重启服务器恢复端点侧，登录交换机 `display current-configuration` 逐条 `undo` 后 `commit` |

## 对照源码

### 怎么开

先确认软硬件前提：`Atlas 800T A3` 或 `Atlas 900 A3 SuperPoD`、`Ascend HDK 25.5.2+`、UB Switch `LingQu Computing Network 1.5.1+`。容器需挂载 DSMI 驱动库，透传有适当权限的设备并确认宿主机驱动放行 [S1]。操作前务必先独立备份端点当前 QoS 基线与交换机现网配置。在 `vllm-ascend` 仓库根目录编译并安装 C++ 扩展（需 `dsmi_common_interface.h`、`libdrvdsmi_host.so`、Python 开发头与 `pybind11`）[C7]：

```bash
cmake -S tools/ai_qos -B tools/ai_qos/build \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_PREFIX=${PWD}/vllm_ascend \
  -DDSMI_INCLUDE_DIR=YOUR_DSMI_INCLUDE_DIR \
  -DDSMI_LIBRARY=YOUR_DSMI_LIBRARY_FILE
cmake --build tools/ai_qos/build -j
cmake --install tools/ai_qos/build
```

扩展安装成功后，使用模块入口运行三键配置与恢复（`ASCEND_RT_VISIBLE_DEVICES` 指定非负整数卡号列表；未设时按 `torch.npu.device_count()` 枚举 `0..N-1`，不做容器逻辑号到另一套物理号的换算）[C3][C6]：

```bash
# 默认 auto 模式（等价于 AIV=high, SDMA=low, PCIEDMA=high）
python -m tools.ai_qos

# manual 模式按三类通道独立分级（均支持 low / middle / high）
python -m tools.ai_qos --mode manual --AIV high --SDMA middle --PCIEDMA high

# 恢复首次快照的端点基线并打印交换机 undo 命令
python -m tools.ai_qos unset
```

```wiki-diagram
file: ai-qos-flow
```

实现中 `apply` 先读取或补采首次端点基线快照（默认存于 `tools/ai_qos_state.json`），写入全局 `fuse` 配置（驱动组合 QoS 开关）、各通道 QoS 源标签及 SDMA 带宽限制，再打印带 `system-view / commit` 的交换机命令并覆盖保存状态文件；**注意若首次采集某通道 `get_qos / get_bw / get_fuse_mode` 失败，脚本仅向 `stderr` 打印 `not saved for restore` 警告并漏记该条目，却仍会继续执行后续写入——若写入成功就会出现硬件已被改动但状态文件无原值可还的窗口，因此发现任何采集不全告警须立即中止且不要向交换机 `commit`，改以预先做的独立备份核对恢复**。`unset` 校验并按快照恢复端点、打印逐行 `undo` 命令后立即删除状态文件（注意 `apply` 覆盖保存命令清单，并非历次并集，也不读取交换机当前配置）[C4][C5][C6]。

### 会报什么错

下表报错原文核对自 `v0.34.0`（`4fdaeb39`），花括号与百分号保留源码占位形式：

| 原文 | 文件与行号 | 含义与处理 |
|---|---|---|
| `ai_qos: dsmi_common_interface.h not found. Pass -DDSMI_INCLUDE_DIR=/path/to/include` | `tools/ai_qos/CMakeLists.txt:44–48` | 编译找不到驱动头文件，核对路径及容器挂载 |
| `ai_qos: drvdsmi_host not found. Pass -DDSMI_LIBRARY=/path/to/libdrvdsmi_host.so` | `tools/ai_qos/CMakeLists.txt:50–54` | 编译找不到库文件，参数需传完整库路径 |
| `Error: no visible NPU devices found.` | `tools/ai_qos.py:144–146` | 未设可见设备且枚举数量 `<= 0`，退出 `1` |
| `Warning: get_qos failed (dev={device_id} master={master_id} ret={ret}); not saved for restore.` / `get_qos failed ...` | `tools/ai_qos.py:187, 203, 404` | 基线采集或写入前读取失败并跳过；若出现在首次采集阶段须立即中止且禁止向交换机 `commit`，防缺原值无法 `unset` 恢复 |
| `[dev:%d] set qos = %d failed, ret = %d` | `tools/ai_qos/ai_qos.cpp:51–55` | 驱动写 QoS 失败，扩展打印错误并返回失败码 |
| `No state file at {state_path}; nothing to undo.` | `tools/ai_qos.py:270–273` | 无可恢复快照，退出 `1` |
| `Warning: restore SDMA mata (dev={device_id} mpamid={mid}) failed, ret = {r}` | `tools/ai_qos.py:284–292` | SDMA 带宽状态恢复失败，流程继续 |
| `Warning: restore fuse gbl (dev={device_id}) failed, ret = {r}` | `tools/ai_qos.py:301–309` | 全局 fuse 配置恢复失败，流程继续 |

状态文件损坏或结构校验失败时，`tools/ai_qos.py:31–36` 打印如下故障恢复指引、尝试删除状态文件并退出 `1`（不执行端点回滚）[C2]：

```text
Failed to parse the state file. Please reboot the server to restore endpoint-side QoS settings. On the switch side, log in and run `sys-view` to enter system view, then run `display current-configuration` to show the current configuration. Find the previously applied switch-side QoS commands, re-enter each command with the `undo` prefix, and finally run `commit` to complete configuration rollback.
```

### 源码位置

- **官方指南与硬件约束**：`Ai_QoS_introduction_en.md`（争用背景、VL 隔离、SP 调度、三键默认配置、AIV 限制、容器设备权限与 Atlas A3 / HDK / UB Switch 版本前提）[S1]；`v0.27.1rc1` ReadTheDocs 页面仅作为同文档历史在线阅读镜像保留，内容以 `4fdaeb39` 仓内原文为准[S9]。
- **Python 配置工具（`v0.34.0` `4fdaeb39`）**：常量与损坏快照提示见 `tools/ai_qos.py#L10-L55`[C2]；设备枚举见 `#L131-L175`[C3]；首次基线采集与补采见 `#L178-L267`[C4]；`run_unset` 恢复与删状态文件见 `#L270-L319`[C5]；`AiqosConfig` 三类通道表（`AIV 4→VL2`、`PCIEDMA 5→VL3`、`SDMA 6→VL4`）、`cacheable/noncacheable` 初始 VL `0/1` 合路命令生成及 CLI 入口见 `#L322-L473`[C6]。
- **C++ 驱动扩展**：CMake 构建与 DSMI 查找见 `tools/ai_qos/CMakeLists.txt`[C7]；DSMI 读写与错误打印见 `tools/ai_qos/ai_qos.cpp`[C8]。
- **口径与待核**：四份等长数据与时隙算例为教学设定[A]，节省 `3` 隙与顺延 `1` 隙由此直接推导[D]；尚缺受支持 Atlas A3 实机的逐设备读回、UB 交换机配置与争用 trace 吞吐实测[I]。
