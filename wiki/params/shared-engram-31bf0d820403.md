---
id: shared-engram-31bf0d820403
title: shared_engram
type: param
origin: seed
evidence: C
summary: >-
  shared_engram 让多个 DeepSeek V4.1 实例共用一份主机词表。A3 映射共享内存，A2 和 A5 按需读取选中的行。默认不连接外部词表池。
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
verified: [releases/v0.34.0]
updated: '2026-12-29'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 六个子键说明与两套后端路径
  开了的代价: 代价与互斥边界
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L668'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L455-L489'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L810-L828'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2432-L2445'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/model.py#L1263-L1297'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/parallel.py#L27-L33'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/shared_rdma.py#L27-L51'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/shared_engram.md#L32-L90'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/shared_engram_rdma.md#L3-L27'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/shared_engram_rdma.md#L39-L80'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L455-L505'
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

先用 `python -m vllm_ascend.shared_engram` 启动持有[Engram 条件记忆](../concepts/engram-conditional-memory.md)词表的独立进程（Owner）。等它输出 `POOL_READY`，再让消费者连接。Owner 需要在所有消费者运行期间保持在线。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `additional_config["shared_engram"]`，默认 `None` | `releases/v0.34.0` 启用时必填 `backend` 和单个 `endpoint` |
| 支持后端 | `"a3"`（MemFabric BM 共享页）与 `"a2"` / `"a5"`（HIXL RDMA / 灵衢 UB 远端取行） | 字面量受 `Literal["a2", "a3", "a5"]` 限制，未知子键直接触发 `extra="forbid"` 报错 |
| 模型与并行条件 | `engram_config.cpu_offload=True`、DeepSeek V4.1、`TP ∈ {1,2,4,8}`、`DCP = 1` 且关闭弹性 EP 和 `embedding_across_dp` | 未开主机卸载或违反昇腾 Engram 并行约束时，启动校验阶段直接抛 `ValueError` |
| A3 专属前提 | 禁止 `--load-format dummy` 与休眠模式 `enable_sleep_mode`，禁传非默认 A2/A5 专属子键 | A3 走 MemFabric BM 内存映射，传入非默认的 `capacity` 或 `listen_port` 会直接报错 |
| A2 / A5 专属前提 | `dp_shared_memory=true` 且**节点本地** Engram 组 `get_engram_dp_size() > 1`、`--shutdown-timeout > 0`、惰性 safetensors 加载 | 跨节点全局 DP 大于 `1` 不能独自证明本地组达标；`--shutdown-timeout <= 0` 或本地组不达标均抛 `ValueError` |

以下示例使用基线的单地址写法。控制端口要与传输服务端口分开，A5 使用 UB 时还需按设备提供通信资源描述。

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

**迁移到 `main`。** 主字段变为 `endpoints: list[str]`。上例的 `"endpoint":"10.0.0.8:29500"` 仍可原样使用，校验器会把字符串包装为单元素列表。只有同时传入两种键名才会触发二者互斥的 `ValueError`。地址本身仍须合法，列表不能为空或包含重复项。

## 六个子键说明与两套后端路径

下表对应 `releases/v0.34.0` 的 `SharedEngramConfig`。未知子键会被拒绝。

| 子键路径 | 类型 | 默认值 | 校验范围与后端归属 |
| --- | --- | --- | --- |
| `shared_engram.backend` | `Literal["a2", "a3", "a5"]` | 必填 | 选择底层共享传输栈：`"a3"` 走 MemFabric BM；`"a2"` 与 `"a5"` 走 HIXL RDMA / UB |
| `shared_engram.endpoint` | `str` | 必填 | Owner 控制地址，格式为 `host:port`，端口范围 1–65535 |
| `shared_engram.capacity` | `int` | `65536` | 单次查找选中行数的启动期下限，配置范围 `[1, 262144]`；仅 `"a2"` / `"a5"` 允许修改 |
| `shared_engram.library_path` | `str \| None` | `None` | HIXL 原生适配动态库路径覆盖；仅 `"a2"` / `"a5"` 可设，`"a3"` 显式设非空报错 |
| `shared_engram.listen_port` | `int \| None` | `None` | 消费者本地 HIXL 监听端口，范围 `[1, 65535]`，与 `local_comm_res` 互斥；仅 `"a2"` / `"a5"` |
| `shared_engram.local_comm_res` | `str \| None` | `None` | 消费者本地通信资源描述符，与 `listen_port` 互斥；仅 `"a2"` / `"a5"` |

**A3 直接映射。** MemFabric BM 将共享页映射到设备可读的地址。消费者只需做一次 `gva_to_va` 地址解析，随后直接查表、反量化，无需逐步暂存或再次解析地址。`capacity` 等四个后端选项只接受默认值。

**A2 / A5 按行读取。** Owner 用一张 NPU 提供 HIXL 服务。它按请求把命中行收集到[主机锁页缓冲](../concepts/host-memory-and-hugepages.md)，消费者读入设备显存后反量化。启用主机卸载且 DP 或 PCP 大于 1 时，配置会自动补开 `dp_shared_memory`，仍须核实本地共享组人数。加载格式限 `auto` 或 `safetensors`，加载策略留空或选 `lazy`。

## 代价与互斥边界

**按行预算容量。** 启动时先取批词元预算与图捕获上限的较大值，再乘单层每个 TP 分片的最大头数。各层头数须能被 TP 整除。将结果、`capacity` 与 65536 三者取最大值，超过 262144 行则启动失败。例如每步最多 8192 个词元，每片最多 12 个头，默认配置就需要 98304 行。每个读取方都要预留对应的设备接收区，Owner 也要为它预留同等行数的锁页暂存区。两层合读超限可改为分层读，单层超限会在本地报错。

**先停消费者，再停 Owner。** A2 / A5 要留出时间归还读取租约。若环境中没有设置 `VLLM_WORKER_SHUTDOWN_TIMEOUT_SECONDS`，配置会补为 120 秒，仍需显式设置正的 `--shutdown-timeout`。异常断连时 Owner 会保留无法确认释放的租约，无法自动回收或透明切换。回到实例本地加载时，移除 `shared_engram` 并重启消费者。

## 对照源码

- 顶层可选字段 [C1] 与单地址、容量、端口和 A3 默认值校验 [C2]。关闭时限、主机卸载和共享内存派生见 [C3]，模型与并行条件见 [C4]。
- `model.py` 按本地共享条件建立读取方 [C5][C6]。`capacity_for_batch` 给出行数公式和上限 [C7]，98304 行为示例推导 [D]。
- 官方指南说明 BM 映射与租约 [S8]、HIXL 读取和合批 [S9]、连接与退出条件 [S10]。`main` 的地址别名转换与列表校验见 [C11]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["shared_engram"]` |
| 所属类 | `AscendConfig` |
| 类型 | `SharedEngramConfig \| None` |
| 默认表达式 | `None` |
| 定义 | `vllm_ascend/ascend_config.py:668` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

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
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
