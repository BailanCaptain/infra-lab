---
id: shared-engram-31bf0d820403
title: shared_engram
type: param
origin: seed
evidence: C
summary: >-
  v0.34.0 起新增的跨实例共享主机 Engram 词表池配置（SharedEngramConfig），支持 Atlas A3（MemFabric BM
  共享主机内存）与 Atlas A2 / A5（HIXL RDMA / UB 按需拉取选中行）两类后端，折入
  backend、endpoint、capacity 等六个子键。
aliases:
  - SharedEngramConfig
  - additional_config.shared_engram
  - shared_engram.backend
  - shared_engram.endpoint
  - shared_engram.capacity
  - shared_engram.library_path
  - shared_engram.listen_port
  - shared_engram.local_comm_res
  - 共享 Engram 配置
relations:
  - to: engram-conditional-memory
    kind: builds-on
    note: 单实例 Engram 主机内存卸载与门控前向原理见那一页，本页聚焦多实例共享词表池客户端配置
  - to: model-runner-v2
    kind: builds-on
    note: 共享 Engram 随 v0.34.0 统一运行在 Model Runner V2 架构下，并与本地 DP/PCP 共享逻辑协同
  - to: ascend-config-system
    kind: builds-on
    note: 对应 SharedEngramConfig 子配置类并开启 extra="forbid"，六个子键按后端分支做严格组合校验
verified:
  - releases/v0.30.0
updated: '2026-12-27'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 六个子键说明与两套后端路径
  开了的代价: 代价与互斥边界
sources:
  - >-
    vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/ascend_config.py#L683
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L455-L507'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L828-L848'
  - 'vllm-ascend@d9945916:vllm_ascend/models/deepseek_v41/model.py#L1265-L1296'
  - 'vllm-ascend@d9945916:vllm_ascend/models/deepseek_v41/engram/parallel.py#L25-L31'
  - 'vllm-ascend@d9945916:vllm_ascend/models/deepseek_v41/engram/shared_rdma.py#L28-L55'
  - 'vllm-ascend@d9945916:vllm_ascend/platform.py#L2431-L2445'
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/feature_guide/shared_engram.md#L34-L96
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/feature_guide/shared_engram_rdma.md#L40-L72
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

`shared_engram` 让独立的持有进程（Owner，`python -m vllm_ascend.shared_engram`）在主机内存中只加载一次 [Engram 条件记忆](../concepts/engram-conditional-memory.md)大词表，供多个 `vllm serve` 消费者实例共享读取。同机或多实例部署 DeepSeek-V4.1 等超大规模 Engram 模型时，不必每个实例都各自驻留上百 GiB 主机词表，也省去重复冷启动读盘时间。

它是自 `v0.34.0` 起新增的 `--additional-config` 顶层字典配置（对应 `SharedEngramConfig`，默认 `None` 即关闭；`v0.30.0` 与 `v0.32.0rc` 尚无此字段）。等待 Owner 输出 `POOL_READY` 后，消费者通过 `--engram-config` 开启主机内存卸载（`cpu_offload`）与本地数据并行共享（`dp_shared_memory`），并在 `--additional-config` 中填入 `shared_engram` 连接词表池：

```bash
# Atlas A3（MemFabric BM 共享内存池）消费者示例
vllm serve /models/DeepSeek-V4.1-Flash \
  --tensor-parallel-size 8 \
  --engram-config '{"cpu_offload":true,"dp_shared_memory":true}' \
  --additional-config '{"shared_engram":{"backend":"a3","endpoint":"10.0.0.8:29500"}}'

# Atlas A2 / A5（HIXL RDMA / UB 远程读，需本机 Engram DP×PCP > 1 且 --shutdown-timeout > 0）消费者示例
vllm serve /models/DeepSeek-V4.1-Flash \
  --tensor-parallel-size 4 --data-parallel-size 2 --data-parallel-size-local 2 \
  --shutdown-timeout 120 \
  --engram-config '{"cpu_offload":true,"dp_shared_memory":true}' \
  --additional-config '{"shared_engram":{"backend":"a5","endpoint":"10.0.0.8:29500","capacity":65536}}'
```

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"shared_engram": {...}}'` | 默认 `None`（走各实例本地 Engram 加载），开启时必填 `backend` 与地址：`v0.34.0` 为单地址 `endpoint: str`，`main` 升级为主字段 `endpoints: list[str]`（保留 `endpoint` 兼容，两者同时填写抛 `ValueError`） |
| 支持后端 | `"a3"`（MemFabric BM 共享页）与 `"a2"` / `"a5"`（HIXL RDMA / 灵衢 UB 远端取行） | 字面量受 `Literal["a2", "a3", "a5"]` 限制，未知子键直接触发 `extra="forbid"` 报错 |
| 必填模型与并行条件 | `engram_config.cpu_offload=True`、DeepSeek V4.1、`TP ∈ {1,2,4,8}`、`DCP = 1` 且未开弹性 EP（`enable_elastic_ep`） | 未开主机卸载或违反昇腾 Engram 并行约束时，启动校验阶段直接抛 `ValueError` |
| A3 专属前提 | 禁止 `--load-format dummy` 与休眠模式 `enable_sleep_mode`，禁传非默认 A2/A5 专属子键 | A3 走 MemFabric BM 内存映射，传入自定义 `capacity` 或 `listen_port` 会直接报错 |
| A2 / A5 专属前提 | `dp_shared_memory=true` 且**节点本地** Engram 组 `get_engram_dp_size() > 1`、`--shutdown-timeout > 0`、惰性 safetensors 加载 | 跨节点全局 DP 大于 `1` 不能独自证明本地组达标；`--shutdown-timeout <= 0` 或本地组不达标均抛 `ValueError` |
| 版本可用性 | `v0.34.0` 起引入（`main` 延续） | 标准 `v0.30.0` 与 `v0.32.0rc` 传此键会在启动校验阶段因未知字段报错 |

## 六个子键说明与两套后端路径

`SharedEngramConfig` 将原本分散的客户端连接与接收缓冲参数统一折入 `shared_engram` 字典内，不再单独暴露顶层裸键。六个子键的精确类型、默认值与校验边界如下：

| 子键路径 | 类型 | 默认值 | 校验范围与后端归属 |
| --- | --- | --- | --- |
| `shared_engram.backend` | `Literal["a2", "a3", "a5"]` | 必填 | 选择底层共享传输栈：`"a3"` 走 MemFabric BM；`"a2"` 与 `"a5"` 走 HIXL RDMA / UB |
| `shared_engram.endpoint` / `endpoints` | `v0.34.0`: `endpoint: str`；`main`: `endpoints: list[str]`（兼容 `endpoint: str`） | 必填（`main` 中二选一，同时传入抛 `ValueError`） | Owner 控制面地址，每项必须符合 `host:port`（`1 <= port <= 65535`）且 `endpoints` 非空去重 |
| `shared_engram.capacity` | `int` | `65536` | 单次查找选中行数的启动期下限，配置范围 `[1, 262144]`；仅 `"a2"` / `"a5"` 允许修改 |
| `shared_engram.library_path` | `str \| None` | `None` | HIXL 原生适配动态库路径覆盖；仅 `"a2"` / `"a5"` 可设，`"a3"` 显式设非空报错 |
| `shared_engram.listen_port` | `int \| None` | `None` | 消费者本地 HIXL 监听端口，范围 `[1, 65535]`，与 `local_comm_res` 严格互斥；仅 `"a2"` / `"a5"` |
| `shared_engram.local_comm_res` | `str \| None` | `None` | 消费者本地通信资源描述符，与 `listen_port` 严格互斥；仅 `"a2"` / `"a5"` |

两套后端在运行时的职责边界截然不同：
- **`backend: "a3"`（直接映射共享页）**：依托 Atlas A3 的 MemFabric BM（Big Memory 共享内存池），Owner 装载主机词表后，消费者一次性完成全局虚拟地址到本地虚拟地址（`gva_to_va(..., LOCAL_DEVICE)`）的地址解析，随后直接读取并反量化词表，无每步暂存拷贝。该路径不支持 `--load-format dummy` 或 `--enable-sleep-mode`，且传入任何非默认的 `capacity`、`library_path`、`listen_port` 或 `local_comm_res` 都会报错 `A3 does not accept A2/A5 shared Engram options`。
- **`backend: "a2"` / `"a5"`（HIXL 远端取行）**：依托高速互联库 HIXL（RDMA 或灵衢 UB）按需拉取本步命中的稀疏行。即使词表驻留主机内存（DRAM），Owner 也需占一张 NPU 服务 HIXL 传输（主机大页与锁页内存注册前提见[主机内存与大页](../concepts/host-memory-and-hugepages.md)）。消费者须同时开启 `engram_config.cpu_offload=True`、`dp_shared_memory=True`（当 `DP > 1` 或 `PCP > 1` 时配置层会自动补开 `dp_shared_memory=True`），且**节点本地** Engram `DP × PCP` 组 `get_engram_dp_size() > 1`；任一不满足即抛 `shared_engram requires Engram cpu_offload and local DP sharing enabled`（跨机全局 DP 大于 `1` 若单机本地组仅为 `1` 仍会失败）。此外须保持惰性（lazy）safetensors 加载，并显式设 `--shutdown-timeout > 0`（未设环境变量时默认补 `VLLM_WORKER_SHUTDOWN_TIMEOUT_SECONDS=120`）以在停机时归还读取租约。

## 代价与互斥边界

- **外部 Owner 进程与租约依赖**：消费者不再持有完整词表，Owner 不可达或 HIXL/BM 链路中断会导致启动或推理失败。异常断连时 Owner 为安全起见会保留未确认归还的暂存区，暂不支持消费者崩溃后的自动回收或 Owner 无感主备切换。回退本地模式需移除 `shared_engram` 重启消费者。
- **启动期容量预算、持有端锁页暂存与 `262144` 上限**：在 `"a2"` / `"a5"` 路径下，缓冲区大小在**启动建连时一次性确定**，并非运行期按每步动态扩容。消费者先取 `max_tokens = max(max_num_batched_tokens, max_cudagraph_capture_size)` 乘单层每 TP 分片最大头数得 `required`，随后按 `max(65536, capacity, required)` 算出协商行数，若超过 `MAX_ROWS = 262144` 则启动直接抛 `ValueError`。通过校验后，消费者每卡分配对应行数的常驻高带宽显存（HBM）接收缓冲，Owner 也为每个连接的 reader 分配同容量的主机锁页暂存区（见[主机内存与大页](../concepts/host-memory-and-hugepages.md)）。运行期若单层查找超出协商容量则本地报错且不自动拆分。
- **版本迁移边界**：`v0.30.0` 与 `v0.32.0rc` 虽已支持本地 Engram 与 `multistream_engram_overlap`，但尚无 `shared_engram`；把 `v0.34.0+` 的共享池脚本搬回旧版本会在构造 `AscendConfig` 时因未知字段直接报错。

## 对照源码

- **配置子类、六子键与跨配置校验**：`main` 字段定义与 `SharedEngramConfig`（含 `endpoints` 与旧单地址 `endpoint` 兼容互斥）见 `ascend_config.py#L455-L507, #L683` [C1][C2]；A2/A5 的 `--shutdown-timeout > 0` 与默认 `VLLM_WORKER_SHUTDOWN_TIMEOUT_SECONDS=120` 校验、A3 的 `cpu_offload` 与禁 `dummy`/休眠校验、以及 `DP/PCP > 1` 自动补开 `dp_shared_memory` 见 `ascend_config.py#L828-L848` [C3]；平台层 `DeepseekV41ForCausalLM`、`TP∈{1,2,4,8}`、`DCP=1` 与禁用弹性 EP 校验见 `platform.py#L2431-L2445` [C7]。
- **模型挂载、本地组判据与启动期容量协商**：`deepseek_v41/model.py#L1265-L1296` 检查 `cpu_offload`、本地 `dp_shared_memory`、惰性 safetensors 加载并计算启动期协商容量 [C4]；本地 Engram 组判据 `get_engram_dp_size() > 1` 见 `engram/parallel.py#L25-L31` [C5]；`MAX_ROWS = 262144` 与 `capacity_for_batch` 见 `engram/shared_rdma.py#L28-L55` [C6]；官方 A3 与 A2/A5 指南见 `shared_engram.md#L34-L96` 与 `shared_engram_rdma.md#L40-L72` [S8][S9]。
- **待核**：尚无多实例并发挂载下 A3 MemFabric BM 与 A5 HIXL UB 的跨机读延迟与带宽利用率实测对比 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["shared_engram"]` |
| 所属类 | `AscendConfig` |
| 类型 | `SharedEngramConfig \| None` |
| 默认表达式 | `None` |
| 定义 | `vllm_ascend/ascend_config.py:683` [C1] |
| 版本 | main · d99459164dddfb6115d7ec6b07fe476a77706a92 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.shared_engram is not None and self.shared_engram.backend in ('a2', 'a5'):
    if getattr(vc, 'shutdown_timeout', 0) <= 0:
        raise ValueError('shared_engram requires --shutdown-timeout > 0 to retire reader leases')
    os.environ.setdefault('VLLM_WORKER_SHUTDOWN_TIMEOUT_SECONDS', '120')
````

````python
if self.shared_engram is not None and self.shared_engram.backend == 'a3':
    if not engram_config or not engram_config.cpu_offload:
        raise ValueError('shared_engram requires Engram cpu_offload')
    if vc.load_config.load_format == 'dummy' or vc.model_config.enable_sleep_mode:
        raise ValueError('Shared host Engram does not support dummy loading or sleep mode')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.shared_engram` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 无 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
